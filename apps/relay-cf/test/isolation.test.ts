/**
 * 隔离矩阵(多租户规划 §12)：A 的 session 拿不到 B 的快照、连不上 B 的设备、
 * 预览隧道打不到 B 的机器。
 *
 * 这里不是在测"权限判断对不对"——那种测法测的是"有没有漏写一处校验"。
 * 这里测的是**架构性质**:A 和 B 各自路由到不同的 Hub DO 实例,物理上没有
 * 一条代码路径能从 A 的连接摸到 B 的存储。所以这份测试的价值不在断言本身,
 * 在于"如果这条测试失败了,说明路由本身错了",而不是"某处少写了个 if"。
 */
import { SELF, env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import type { Directory } from '../src/directory.ts';

const ORIGIN = 'https://agents.test';
const SHARED_PRIVATE_KEY_B64 = 'MC4CAQAwBQYDK2VwBCIEIKp6jkEtqEfIsZ6ZInPAC1Nk94HPDs9vSZ8fLLKXWN7c';

function toB64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function mintSharedCookie(userId: string): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', fromB64(SHARED_PRIVATE_KEY_B64), { name: 'Ed25519' }, false, [
    'sign',
  ]);
  const payload = `${userId}.${Date.now() + 60_000}`;
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(payload));
  return `chaxus_session=v1.${toB64url(new TextEncoder().encode(payload))}.${toB64url(new Uint8Array(sig))}`;
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  SELF.fetch(`${ORIGIN}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });

/** 用某个账号的 cookie 配对一台设备,拿到 deviceToken。 */
async function pairAs(cookie: string, name: string): Promise<{ token: string; deviceId: string }> {
  const start = (await (await post('/api/device/code', { name })).json()) as { deviceCode: string; userCode: string };
  await post('/api/pairing/decide', { code: start.userCode, approve: true }, { Cookie: cookie });
  const claim = (await (await post('/api/device/token', { deviceCode: start.deviceCode })).json()) as {
    token: string;
    deviceId: string;
  };
  return claim;
}

beforeEach(async () => {
  await runInDurableObject(env.DIRECTORY.getByName('directory'), async (_i: Directory, state) => {
    for (const t of ['users', 'devices', 'pairings']) state.storage.sql.exec(`DELETE FROM ${t}`);
  });
});

describe('隔离矩阵:两个账号谁也碰不到谁', () => {
  it('**A 的快照里没有 B 的设备**', async () => {
    const aliceCookie = await mintSharedCookie('gh:alice');
    const bobCookie = await mintSharedCookie('gh:bob');
    const alice = await pairAs(aliceCookie, 'alice-mac');
    const bob = await pairAs(bobCookie, 'bob-mac');

    const aliceDevice = await SELF.fetch(`${ORIGIN}/ws?role=cli`, {
      headers: { Upgrade: 'websocket', 'x-agents-token': alice.token },
    });
    expect(aliceDevice.status).toBe(101);
    aliceDevice.webSocket!.accept();
    const bobDevice = await SELF.fetch(`${ORIGIN}/ws?role=cli`, {
      headers: { Upgrade: 'websocket', 'x-agents-token': bob.token },
    });
    expect(bobDevice.status).toBe(101);
    bobDevice.webSocket!.accept();

    const aliceWeb = await SELF.fetch(`${ORIGIN}/ws?role=web`, {
      headers: { Upgrade: 'websocket', Cookie: aliceCookie },
    });
    expect(aliceWeb.status).toBe(101);
    const frames: { t: string; devices?: { id: string }[] }[] = [];
    aliceWeb.webSocket!.addEventListener('message', (e) => frames.push(JSON.parse(e.data as string)));
    aliceWeb.webSocket!.accept();
    await new Promise((res) => setTimeout(res, 50));

    const snap = frames.find((f) => f.t === 'snapshot');
    const ids = snap?.devices?.map((d) => d.id) ?? [];
    expect(ids).toContain(alice.deviceId);
    expect(ids).not.toContain(bob.deviceId);

    aliceDevice.webSocket!.close();
    bobDevice.webSocket!.close();
    aliceWeb.webSocket!.close();
  });

  it('**A 的预览隧道打不到 B 的设备** —— 502 离线,不是转发到 B 的机器上', async () => {
    const aliceCookie = await mintSharedCookie('gh:alice');
    const bobCookie = await mintSharedCookie('gh:bob');
    const bob = await pairAs(bobCookie, 'bob-mac');

    // Bob 的设备在线
    const bobDevice = await SELF.fetch(`${ORIGIN}/ws?role=cli`, {
      headers: { Upgrade: 'websocket', 'x-agents-token': bob.token },
    });
    expect(bobDevice.status).toBe(101);
    bobDevice.webSocket!.accept();

    // A 拿着自己的 cookie,试着预览 B 的 deviceId —— A 的 Hub 里根本没有这个设备的连接,
    // 不管 B 的设备是不是真的在线,A 这边看到的永远是"离线"。
    const r = await SELF.fetch(`${ORIGIN}/p/${bob.deviceId}/3000/`, { headers: { Cookie: aliceCookie } });
    expect(r.status).toBe(502);

    bobDevice.webSocket!.close();
  });

  it('**A 的 /api/devices 里没有 B 的设备**', async () => {
    const aliceCookie = await mintSharedCookie('gh:alice');
    const bobCookie = await mintSharedCookie('gh:bob');
    await pairAs(aliceCookie, 'alice-mac');
    await pairAs(bobCookie, 'bob-mac');

    const list = (await (
      await SELF.fetch(`${ORIGIN}/api/devices`, { headers: { Cookie: aliceCookie } })
    ).json()) as { devices: { name: string }[] };
    expect(list.devices.map((d) => d.name)).toEqual(['alice-mac']);
  });

  it('**A 吊销不了 B 的设备**(通过真实 HTTP 层,不是直接调数据层)', async () => {
    const aliceCookie = await mintSharedCookie('gh:alice');
    const bobCookie = await mintSharedCookie('gh:bob');
    const bob = await pairAs(bobCookie, 'bob-mac');

    const del = await SELF.fetch(`${ORIGIN}/api/devices/${bob.deviceId}`, {
      method: 'DELETE',
      headers: { Cookie: aliceCookie },
    });
    expect(del.status).toBe(404); // "不是你的设备"和"设备不存在"故意长得一样,不泄露存在性

    // B 的令牌应该照常能用 —— A 那次失败的吊销请求什么也没改
    const stillWorks = await SELF.fetch(`${ORIGIN}/ws?role=cli`, {
      headers: { Upgrade: 'websocket', 'x-agents-token': bob.token },
    });
    expect(stillWorks.status).toBe(101);
    stillWorks.webSocket!.accept();
    stillWorks.webSocket!.close();
  });
});
