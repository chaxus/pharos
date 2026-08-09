/**
 * 配对的 HTTP 面 + 设备令牌握手。
 *
 * 这里验的是**边界**,不是数据层(那在 accounts.test.ts):
 * 哪些入口不需要凭据、哪些必须要、猜短码会不会被挡、
 * 以及最关键的一条——**deviceId 从令牌记录来,不再由客户端自报**。
 */
import { SELF, env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import type { Directory } from '../src/directory.ts';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';
const IP = '203.0.113.50';

const dir = () => env.DIRECTORY.getByName('directory');

beforeEach(async () => {
  await runInDurableObject(dir(), async (_i: Directory, state) => {
    for (const t of ['users', 'devices', 'pairings']) state.storage.sql.exec(`DELETE FROM ${t}`);
  });
  // 配对限流和登录限流分开,两边都清
  for (const shard of [`pair:${IP}`, `ip:${IP}`, 'pair:unknown', `code:${IP}`]) {
    await runInDurableObject(env.LIMITER.getByName(shard), async (_i, state) => {
      state.storage.sql.exec(`DELETE FROM fails`);
    });
  }
});

async function session(): Promise<string> {
  const r = await SELF.fetch(`${ORIGIN}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: KEY }),
  });
  return r.headers.get('set-cookie')!.split(';')[0]!;
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  SELF.fetch(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': IP, ...headers },
    body: JSON.stringify(body),
  });

/** 完整走一遍：起码 → 批准 → 兑换,返回明文令牌。 */
async function pair(name = 'macbook'): Promise<{ token: string; deviceId: string }> {
  const cookie = await session();
  const start = (await (await post('/api/device/code', { name })).json()) as {
    deviceCode: string;
    userCode: string;
  };
  await post('/api/pairing/decide', { code: start.userCode, approve: true }, { Cookie: cookie });
  const claimed = (await (await post('/api/device/token', { deviceCode: start.deviceCode })).json()) as {
    token: string;
    deviceId: string;
  };
  return claimed;
}

describe('配对入口的鉴权边界', () => {
  it('**起配对不需要凭据** —— 设备此刻还没有任何凭据', async () => {
    const r = await post('/api/device/code', { name: 'mac' });
    expect(r.status).toBe(200);
    const b = (await r.json()) as { deviceCode: string; userCode: string; interval: number };
    expect(b.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(b.deviceCode.length).toBeGreaterThan(20);
    // 短码和长码必须是两个东西:短码要过人眼,长码不能
    expect(b.deviceCode).not.toContain(b.userCode);
  });

  it('**返回的 verifyUrl 指向 /link,带着这次的短码** —— CLI 靠这个打印/打开批准页', async () => {
    const r = await post('/api/device/code', { name: 'mac' });
    const b = (await r.json()) as { userCode: string; verifyUrl: string };
    expect(b.verifyUrl).toBe(`${ORIGIN}/link?code=${encodeURIComponent(b.userCode)}`);
  });

  it('查看和批准都必须带会话', async () => {
    expect((await SELF.fetch(`${ORIGIN}/api/pairing?code=AAAA-BBBB`)).status).toBe(401);
    expect((await post('/api/pairing/decide', { code: 'AAAA-BBBB' })).status).toBe(401);
    expect((await SELF.fetch(`${ORIGIN}/api/devices`)).status).toBe(401);
  });

  it('**轮询等待不算失败** —— 否则正常的等待会把自己限流掉', async () => {
    const start = (await (await post('/api/device/code', { name: 'mac' })).json()) as { deviceCode: string };
    for (let i = 0; i < 15; i++) {
      const r = await post('/api/device/token', { deviceCode: start.deviceCode });
      expect(r.status).toBe(202);
      expect((await r.json()).status).toBe('pending');
    }
  });

  it('**猜短码会被限流** —— 8 位短码光靠熵不够', async () => {
    const cookie = await session();
    let sawLimit = false;
    for (let i = 0; i < 15; i++) {
      const r = await SELF.fetch(`${ORIGIN}/api/pairing?code=ZZZZ-${String(i).padStart(4, '2')}`, {
        headers: { Cookie: cookie, 'cf-connecting-ip': IP },
      });
      if (r.status === 429) {
        sawLimit = true;
        break;
      }
      expect(r.status).toBe(404);
    }
    expect(sawLimit).toBe(true);
  });

  it('**疯狂起码也会被限流** —— 没有码可猜时,灌垃圾配对记录本身就是攻击', async () => {
    let sawLimit = false;
    for (let i = 0; i < 15; i++) {
      const r = await post('/api/device/code', { name: `flood-${i}` });
      if (r.status === 429) {
        sawLimit = true;
        break;
      }
      expect(r.status).toBe(200);
    }
    expect(sawLimit).toBe(true);
  });

  it('起码限流和猜码限流是分开的两个预算', async () => {
    // 起满一个,另一个应该还没受影响
    for (let i = 0; i < 10; i++) await post('/api/device/code', { name: `x-${i}` });
    const blocked = await post('/api/device/code', { name: 'over' });
    expect(blocked.status).toBe(429);

    const cookie = await session();
    const lookup = await SELF.fetch(`${ORIGIN}/api/pairing?code=AAAA-BBBB`, {
      headers: { Cookie: cookie, 'cf-connecting-ip': IP },
    });
    expect(lookup.status).toBe(404); // 没被 429,说明用的是另一个预算
  });
});

describe('配对全流程', () => {
  it('起码 → 批准 → 兑换,拿到 agt_ 令牌', async () => {
    const { token, deviceId } = await pair();
    expect(token.startsWith('agt_')).toBe(true);
    expect(deviceId).toBeTruthy();
  });

  it('批准页显示设备名和来源 IP —— 这是识破钓鱼的唯一线索', async () => {
    const cookie = await session();
    const start = (await (await post('/api/device/code', { name: 'someone-elses-box' })).json()) as {
      userCode: string;
    };
    const view = (await (
      await SELF.fetch(`${ORIGIN}/api/pairing?code=${start.userCode}`, { headers: { Cookie: cookie } })
    ).json()) as { deviceName: string; originIp: string };
    expect(view.deviceName).toBe('someone-elses-box');
    expect(view.originIp).toBe(IP);
  });

  it('拒绝之后兑换得到 denied', async () => {
    const cookie = await session();
    const start = (await (await post('/api/device/code', { name: 'mac' })).json()) as {
      deviceCode: string;
      userCode: string;
    };
    await post('/api/pairing/decide', { code: start.userCode, approve: false }, { Cookie: cookie });
    const r = await post('/api/device/token', { deviceCode: start.deviceCode });
    expect(r.status).toBe(400);
    expect((await r.json()).status).toBe('denied');
  });
});

describe('设备令牌握手', () => {
  it('**deviceId 来自令牌记录,不是客户端自报的** —— 这是那条越权的修法', async () => {
    const { token, deviceId } = await pair('real-name');
    // 故意在 query 里塞一个别的 device,服务端必须无视它
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=i-am-someone-else`, {
      headers: { Upgrade: 'websocket', 'x-agents-token': token },
    });
    expect(r.status).toBe(101);
    r.webSocket!.accept();

    // 快照里出现的应当是服务端分配的 id
    const cookie = await session();
    const web = await SELF.fetch(`${ORIGIN}/ws?role=web`, { headers: { Upgrade: 'websocket', Cookie: cookie } });
    const frames: { t: string; devices?: { id: string }[] }[] = [];
    web.webSocket!.addEventListener('message', (e) => frames.push(JSON.parse(e.data as string)));
    web.webSocket!.accept();
    await new Promise((res) => setTimeout(res, 50));

    const snap = frames.find((f) => f.t === 'snapshot');
    const ids = snap?.devices?.map((d) => d.id) ?? [];
    expect(ids).toContain(deviceId);
    expect(ids).not.toContain('i-am-someone-else');
    web.webSocket!.close();
    r.webSocket!.close();
  });

  it('**吊销之后连不上了**', async () => {
    const { token, deviceId } = await pair();
    const cookie = await session();
    const del = await SELF.fetch(`${ORIGIN}/api/devices/${deviceId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie },
    });
    expect(del.status).toBe(200);

    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli`, {
      headers: { Upgrade: 'websocket', 'x-agents-token': token },
    });
    expect(r.status).toBe(401);
  });

  it('乱造的令牌连不上', async () => {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli`, {
      headers: { Upgrade: 'websocket', 'x-agents-token': 'agt_nope' },
    });
    expect(r.status).toBe(401);
  });

  it('**共享密钥仍然能用** —— 老设备和 fork 不该被这次改动踢下线', async () => {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=legacy-box`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    expect(r.status).toBe(101);
    r.webSocket!.accept(); // 必须先 accept 才能 close,否则运行时会抛
    r.webSocket!.close();
  });

  it('设备列表里不含任何令牌形状的东西', async () => {
    await pair();
    const cookie = await session();
    const body = await (await SELF.fetch(`${ORIGIN}/api/devices`, { headers: { Cookie: cookie } })).text();
    expect(body).not.toContain('agt_');
    expect(body).not.toContain('token');
  });
});
