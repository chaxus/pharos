/**
 * 登录通知。
 *
 * 两件事错了都是**静默的**:签名算错时 Lark 照样回 HTTP 200(只在 body 里给非零 code),
 * 于是"通知没来"你只会以为没人登录;而"拦住之后每次都发"会把一个免鉴权端点变成
 * 刷屏放大器——攻击者一个请求换你一条消息,不停发。
 */
import { SELF, env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { Limiter } from '../src/limiter.ts';
import { notifySignIn } from '../src/notify.ts';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';

/** 限流按 IP 分片,所以测试要自报一个固定 IP,否则和别的用例挤在兜底分片里。 */
const IP = '203.0.113.7';

const tryLogin = (key: string): Promise<Response> =>
  SELF.fetch(`${ORIGIN}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP },
    body: JSON.stringify({ key }),
  });

/** 拦下所有出站 fetch,记录发往 webhook 的请求体。 */
function captureWebhook(): { sent: Record<string, unknown>[] } {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/hook/')) {
      sent.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({ code: 0, msg: 'success' }), { status: 200 });
    }
    return new Response(null, { status: 404 });
  });
  return { sent };
}

beforeEach(async () => {
  await runInDurableObject(env.LIMITER.getByName(`ip:${IP}`), async (_i: Limiter, state) => {
    state.storage.sql.exec(`DELETE FROM fails`);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('签名', () => {
  it('按 Lark 的方案签:key 是 "timestamp\\nsecret",数据为空,再 base64', async () => {
    const { sent } = captureWebhook();
    await notifySignIn(
      { LARK_WEBHOOK_URL: 'https://open.larksuite.com/open-apis/bot/v2/hook/abc', LARK_WEBHOOK_SECRET: 'demo' },
      new Request(`${ORIGIN}/api/login`),
    );
    expect(sent).toHaveLength(1);
    const body = sent[0]!;
    const timestamp = String(body.timestamp);

    // 独立复算一遍,而不是照抄实现
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(`${timestamp}\ndemo`),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const mac = await crypto.subtle.sign('HMAC', key, new Uint8Array(0));
    expect(body.sign).toBe(btoa(String.fromCharCode(...new Uint8Array(mac))));
    expect(body.msg_type).toBe('text');
  });

  it('没配 secret 时不带签名字段', async () => {
    const { sent } = captureWebhook();
    await notifySignIn(
      { LARK_WEBHOOK_URL: 'https://open.larksuite.com/open-apis/bot/v2/hook/abc' },
      new Request(`${ORIGIN}/api/login`),
    );
    expect(sent[0]).not.toHaveProperty('sign');
    expect(sent[0]).not.toHaveProperty('timestamp');
  });

  it('没配 URL 时什么都不发 —— fork 开箱即用,不该往谁的群里发消息', async () => {
    const { sent } = captureWebhook();
    await notifySignIn({}, new Request(`${ORIGIN}/api/login`));
    expect(sent).toHaveLength(0);
  });

  it('webhook 挂了也不能让登录失败', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('network down');
    });
    await expect(
      notifySignIn({ LARK_WEBHOOK_URL: 'https://open.larksuite.com/open-apis/bot/v2/hook/abc' }, new Request(ORIGIN)),
    ).resolves.toBeUndefined();
  });
});

describe('消息内容', () => {
  it('**不含密钥** —— 通知会进聊天记录,那里不该出现能登录的东西', async () => {
    const { sent } = captureWebhook();
    await notifySignIn(
      { LARK_WEBHOOK_URL: 'https://open.larksuite.com/open-apis/bot/v2/hook/abc' },
      new Request(`${ORIGIN}/api/login`, { headers: { 'CF-Connecting-IP': '203.0.113.7' } }),
    );
    const text = JSON.stringify(sent[0]);
    expect(text).not.toContain(KEY);
    expect(text).toContain('203.0.113.7'); // 但要说清是谁登的
  });
});

/**
 * 放大器防护的实际所在。
 *
 * 通知本身发不发,取决于这个状态机返回 'justBlocked' 还是 'blocked' ——
 * 只有前者会触发一条消息。所以这里直接验状态机,而不是去拦 Worker 的出站 fetch
 * (拦不到:Worker 跑在自己的 isolate 里,用的是它自己的 fetch,`vi.stubGlobal` 够不着)。
 */
describe('失败状态机', () => {
  it('阈值内是 ok,跨过那一次是 justBlocked,之后一律 blocked', async () => {
    await runInDurableObject(env.LIMITER.getByName(`ip:${IP}`), async (instance: Limiter) => {
      const note = (): Promise<string> => instance.note();

      for (let i = 0; i < 9; i++) expect(await note()).toBe('ok');
      // 第 10 次跨过阈值:唯一会发通知的一次
      expect(await note()).toBe('justBlocked');
      // 之后无论打多少次,都不再是 justBlocked —— 一个请求换一条消息就是刷屏放大器
      for (let i = 0; i < 20; i++) expect(await note()).toBe('blocked');
    });
  });

  it('HTTP 层面上:未到阈值 401,到了 429', async () => {
    for (let i = 0; i < 9; i++) expect((await tryLogin('wrong')).status).toBe(401);
    expect((await tryLogin('wrong')).status).toBe(429);
    expect((await tryLogin(KEY)).status).toBe(204); // 正确密钥仍然放行
  });
});
