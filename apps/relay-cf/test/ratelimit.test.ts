/**
 * 登录限流。
 *
 * 这两条断言都是**回归测试**,对应实际写错并被自测抓到的两版实现:
 *   1. 计数曾放在 DO 内存里 —— hibernation 一休眠就清零,连发 12 次错误密钥全部放行。
 *   2. 曾经"先查限流再验密钥" —— 结果任何人狂发错误请求就能把唯一的合法用户锁在门外。
 * 详见 changelog/2026-08-02-first-day-in-production §7③。
 */
import { SELF, env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import type { Hub } from '../src/hub.ts';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';

const tryLogin = (key: string): Promise<Response> =>
  SELF.fetch(`${ORIGIN}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key }),
  });

/** 打满阈值(实现里是 10 次/10 分钟窗口)。 */
async function exhaust(): Promise<void> {
  for (let i = 0; i < 10; i++) await tryLogin('wrong');
}

describe('登录限流', () => {
  // DO 存储在同一个测试文件内是共享的,不清场的话前一条用例攒下的失败会污染后一条
  // (第一次写就是这么挂的:最后一条期望 401,却拿到上面几条留下的 429)。
  beforeEach(async () => {
    await runInDurableObject(env.HUB.getByName('hub'), async (_i: Hub, state) => {
      state.storage.sql.exec(`DELETE FROM login_fails`);
    });
  });

  it('阈值内的失败仍返回 401', async () => {
    for (let i = 0; i < 3; i++) {
      expect((await tryLogin('wrong')).status).toBe(401);
    }
  });

  it('超过阈值后失败返回 429', async () => {
    await exhaust();
    const r = await tryLogin('wrong');
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBeTruthy();
  });

  it('**限流期间正确密钥依然放行** —— 否则等于把主人锁在门外(DoS 面)', async () => {
    await exhaust();
    expect((await tryLogin('wrong')).status).toBe(429);

    const ok = await tryLogin(KEY);
    expect(ok.status).toBe(204);
    expect(ok.headers.get('set-cookie')).toBeTruthy();
  });

  it('**失败计数落在 SQLite 而不是内存** —— hibernation 会清空内存', async () => {
    await exhaust();
    const stub = env.HUB.getByName('hub');
    await runInDurableObject(stub, async (_instance: Hub, state) => {
      const n = state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM login_fails`).one().n;
      expect(n).toBeGreaterThanOrEqual(10);
    });
  });

  it('成功登录不清零计数(避免猜中一次就重置爆破预算)', async () => {
    await exhaust();
    await tryLogin(KEY);
    expect((await tryLogin('wrong')).status).toBe(429);
  });

  it('**拦住之后不再写库** —— 否则陌生人能靠爆破耗光每天的写配额,把会话历史一起拖垮', async () => {
    await exhaust();
    const rows = async (): Promise<number> => {
      let n = 0;
      await runInDurableObject(env.HUB.getByName('hub'), async (_i: Hub, state) => {
        n = state.storage.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM login_fails`).one().n;
      });
      return n;
    };
    const before = await rows();
    for (let i = 0; i < 25; i++) expect((await tryLogin('wrong')).status).toBe(429);
    // 25 次继续爆破,一行都不该多写:每天的行写额度是最紧的那个,而这条路径不需要密钥。
    expect(await rows()).toBe(before);
  });

  it('窗口外的旧失败会被清掉', async () => {
    const stub = env.HUB.getByName('hub');
    // 塞 20 条 11 分钟前的失败:早于 10 分钟窗口,不该再拦人
    await runInDurableObject(stub, async (_i: Hub, state) => {
      const old = Date.now() - 11 * 60_000;
      for (let k = 0; k < 20; k++) state.storage.sql.exec(`INSERT INTO login_fails (ts) VALUES (?)`, old);
    });
    expect((await tryLogin('wrong')).status).toBe(401);
  });
});
