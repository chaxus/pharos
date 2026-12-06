/**
 * 鉴权矩阵 —— 这是整个项目最不能错的地方(见根 CLAUDE.md 安全红线)。
 *
 * 覆盖三条入口:HTTP API、网页 WS、设备 CLI WS,外加预览隧道。
 * 每条都要验"没凭据进不来"和"有凭据进得来"两侧。
 */
import { SELF, env, runInDurableObject } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import type { Directory } from '../src/directory.ts';
import { currentUser } from '../src/auth.ts';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';
// 配对私钥,只用来在测试里签发"身份服务会签发的那种" cookie —— 公钥在 vitest.config.ts。
const SHARED_PRIVATE_KEY_B64 = 'MC4CAQAwBQYDK2VwBCIEIKp6jkEtqEfIsZ6ZInPAC1Nk94HPDs9vSZ8fLLKXWN7c';

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toB64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 造一个跟 chaxus/auth 里 mintSession() 格式完全一样的 cookie,不依赖那个仓库。 */
async function mintSharedCookie(userId: string, expiresInMs = 60_000): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', fromB64(SHARED_PRIVATE_KEY_B64), { name: 'Ed25519' }, false, [
    'sign',
  ]);
  const payload = `${userId}.${Date.now() + expiresInMs}`;
  const sig = await crypto.subtle.sign({ name: 'Ed25519' }, key, new TextEncoder().encode(payload));
  return `chaxus_session=v1.${toB64url(new TextEncoder().encode(payload))}.${toB64url(new Uint8Array(sig))}`;
}

/** 登录一次,返回可直接用于后续请求的 Cookie 头。 */
async function loginCookie(key = KEY): Promise<string> {
  const r = await SELF.fetch(`${ORIGIN}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key }),
  });
  expect(r.status).toBe(204);
  const setCookie = r.headers.get('set-cookie');
  expect(setCookie).toBeTruthy();
  return setCookie!.split(';')[0]!;
}

describe('HTTP 鉴权', () => {
  it('未登录访问 /api/me 应 401', async () => {
    const r = await SELF.fetch(`${ORIGIN}/api/me`);
    expect(r.status).toBe(401);
  });

  it('密钥错误应 401 且不发 cookie', async () => {
    const r = await SELF.fetch(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'nope' }),
    });
    expect(r.status).toBe(401);
    expect(r.headers.get('set-cookie')).toBeNull();
  });

  it('请求体不是合法 JSON 也应 401(而不是 500)', async () => {
    const r = await SELF.fetch(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    });
    expect(r.status).toBe(401);
  });

  it('密钥正确应 204 并下发 HttpOnly cookie', async () => {
    const r = await SELF.fetch(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: KEY }),
    });
    expect(r.status).toBe(204);
    const c = r.headers.get('set-cookie') ?? '';
    expect(c).toContain('HttpOnly');
    expect(c).toContain('SameSite=Lax');
  });

  /**
   * cookie 里**不能**是 AGENTS_KEY 本身。
   *
   * 从前它就是:于是任何能读到 cookie 的东西(共享的机器、乱装的扩展、将来某个设置页上的
   * XSS)拿走的不只是一次网页会话,而是**同时能接设备的那把钥匙**。现在它只是一个签名过的
   * 身份凭证 —— 证明"你是谁",证明不了别的。
   */
  it('**cookie 里不含 AGENTS_KEY** —— 网页会话和设备凭据必须是两样东西', async () => {
    const cookie = await loginCookie();
    expect(cookie).not.toContain(KEY);
    expect(cookie.startsWith('agents_session=v1.')).toBe(true);
  });

  it('带 cookie 访问 /api/me 应 204', async () => {
    const cookie = await loginCookie();
    const r = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
    expect(r.status).toBe(204);
  });

  it('伪造的 cookie 值应 401', async () => {
    for (const bad of ['agents_session=wrong', 'agents_session=v1.abc.def', 'agents_session=v1..']) {
      const r = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: bad } });
      expect(r.status).toBe(401);
    }
  });

  it('**改一个字节签名就不成立** —— 否则等于没签', async () => {
    const cookie = await loginCookie(); // agents_session=v1.<payload>.<sig>
    const [name, value] = cookie.split('=');
    const parts = value!.split('.');
    // 篡改载荷(把身份换掉),签名保持原样
    const forged = `${name}=${parts[0]}.${btoa('someone-else.9999999999999')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')}.${parts[2]}`;
    const r = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: forged } });
    expect(r.status).toBe(401);
  });

  /**
   * 旧 cookie(明文密钥)必须**失效**,而不是被当成有效身份。
   * 它没有 v1. 前缀,所以连解析都进不去 —— 前缀存在的理由就是这个。
   */
  it('**旧的明文密钥 cookie 不再被接受**,且登录时会被清掉', async () => {
    const stale = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: `agents_key=${KEY}` } });
    expect(stale.status).toBe(401);

    const r = await SELF.fetch(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: `agents_key=${KEY}` },
      body: JSON.stringify({ key: KEY }),
    });
    const all = r.headers.getSetCookie();
    expect(all.some((c) => c.startsWith('agents_session=v1.'))).toBe(true);
    expect(all.some((c) => c.startsWith('agents_key=') && c.includes('Max-Age=0'))).toBe(true);
  });
});

describe('WebSocket 鉴权', () => {
  it('网页 WS 无 cookie 应 401', async () => {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=web`, { headers: { Upgrade: 'websocket' } });
    expect(r.status).toBe(401);
  });

  it('网页 WS 带 cookie 应升级成功(101)', async () => {
    const cookie = await loginCookie();
    const r = await SELF.fetch(`${ORIGIN}/ws?role=web`, { headers: { Upgrade: 'websocket', Cookie: cookie } });
    expect(r.status).toBe(101);
    r.webSocket?.accept();
    r.webSocket?.close();
  });

  it('设备 CLI 不带 x-agents-key 应 401', async () => {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=d1`, { headers: { Upgrade: 'websocket' } });
    expect(r.status).toBe(401);
  });

  it('设备 CLI 用错误密钥应 401', async () => {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=d1`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': 'wrong' },
    });
    expect(r.status).toBe(401);
  });

  it('设备 CLI 带正确密钥应升级成功', async () => {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=d1`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    expect(r.status).toBe(101);
    r.webSocket?.accept();
    r.webSocket?.close();
  });

  it('网页的 cookie 不能当 CLI 凭据用(角色不能混)', async () => {
    const cookie = await loginCookie();
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=d1`, {
      headers: { Upgrade: 'websocket', Cookie: cookie },
    });
    expect(r.status).toBe(401);
  });

  it('非 websocket 请求打到 /ws 应 426', async () => {
    const cookie = await loginCookie();
    const r = await SELF.fetch(`${ORIGIN}/ws?role=web`, { headers: { Cookie: cookie } });
    expect(r.status).toBe(426);
  });
});

describe('预览隧道鉴权', () => {
  it('无 cookie 访问预览应 401(不能靠猜设备名绕过)', async () => {
    const r = await SELF.fetch(`${ORIGIN}/p/some-device/5173/`);
    expect(r.status).toBe(401);
  });

  it('带 cookie 但设备不在线应 502 而不是 401', async () => {
    const cookie = await loginCookie();
    const r = await SELF.fetch(`${ORIGIN}/p/offline-device/5173/`, { headers: { Cookie: cookie } });
    expect(r.status).toBe(502);
  });

  it('Referer 兜底路径同样要求鉴权', async () => {
    // 预览页里的绝对路径资源靠 Referer 找回归属,这条路径也不能绕过 cookie
    const r = await SELF.fetch(`${ORIGIN}/assets/app.js`, {
      headers: { Referer: `${ORIGIN}/p/some-device/5173/` },
    });
    expect(r.status).not.toBe(200);
  });
});

describe('GET /api/config', () => {
  it('不需要登录就能读', async () => {
    const r = await SELF.fetch(`${ORIGIN}/api/config`);
    expect(r.status).toBe(200);
  });

  it('**只配了 AUTH_PUBLIC_KEY、没配 AUTH_SERVICE_URL 时,两个按钮的 URL 都是 null** —— 半配等于没配,不能让登录页出现一个死路按钮', async () => {
    // 测试环境(vitest.config.ts)本来就是这个状态:公钥有,身份服务地址没有。
    expect(env.AUTH_PUBLIC_KEY).toBeTruthy();
    expect((env as { AUTH_SERVICE_URL?: string }).AUTH_SERVICE_URL).toBeFalsy();
    const r = await SELF.fetch(`${ORIGIN}/api/config`);
    const body = (await r.json()) as { githubAuthUrl: string | null; googleAuthUrl: string | null };
    expect(body.githubAuthUrl).toBeNull();
    // Google 依赖同一个 identityConfigured 前提,身份服务没配好,Google 也不该单独放行。
    expect(body.googleAuthUrl).toBeNull();
  });
});

describe('共享身份服务的 session(GitHub 登录,§2026-08-09 设计)', () => {
  // Directory 是全局单实例,users 表跨测试文件共用存储(见 pairing.test.ts/accounts.test.ts
  // 的同一条约定)。这里只涉及 shared session 的测试会经过 /api/me 真实创建用户行,
  // 所以每个用例前清一次,不依赖执行顺序或别的文件留下了什么。
  beforeEach(async () => {
    const dir = env.DIRECTORY.getByName('directory');
    await runInDurableObject(dir, async (_i: Directory, state) => {
      state.storage.sql.exec(`DELETE FROM users`);
    });
  });

  it('**没配 AUTH_PUBLIC_KEY 时,即使 cookie 合法也不认** —— 默认关闭这条必须是真的关闭', async () => {
    const cookie = await mintSharedCookie('gh:12345');
    const request = new Request(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
    const userId = await currentUser(request, { AGENTS_KEY: KEY, AUTH_PUBLIC_KEY: undefined });
    expect(userId).toBeNull();
  });

  it('配了公钥之后,合法签名的 cookie 能认出 gh:<id>', async () => {
    const cookie = await mintSharedCookie('gh:12345');
    const request = new Request(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
    const userId = await currentUser(request, { AGENTS_KEY: KEY, AUTH_PUBLIC_KEY: env.AUTH_PUBLIC_KEY });
    expect(userId).toBe('gh:12345');
  });

  it('**改一个字节签名就不成立**,跟 owner session 的要求一样严格', async () => {
    const cookie = await mintSharedCookie('gh:12345');
    const [name, value] = cookie.split('=');
    const parts = value!.split('.');
    const forged = `${name}=${parts[0]}.${toB64url(new TextEncoder().encode('gh:99999.9999999999999'))}.${parts[2]}`;
    const request = new Request(`${ORIGIN}/api/me`, { headers: { Cookie: forged } });
    const userId = await currentUser(request, { AGENTS_KEY: KEY, AUTH_PUBLIC_KEY: env.AUTH_PUBLIC_KEY });
    expect(userId).toBeNull();
  });

  it('过期的 shared session 不被接受', async () => {
    const cookie = await mintSharedCookie('gh:12345', -1000); // 已经过期
    const request = new Request(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
    const userId = await currentUser(request, { AGENTS_KEY: KEY, AUTH_PUBLIC_KEY: env.AUTH_PUBLIC_KEY });
    expect(userId).toBeNull();
  });

  it('owner cookie 和 shared cookie 是两个互不相关的身份,谁也冒充不了谁', async () => {
    const ownerCookie = await loginCookie();
    // 把 owner 的 cookie 值硬塞进 chaxus_session 这个名字下 —— 格式一样(都是 v1.<payload>.<sig>),
    // 但签名算法不同(HMAC vs Ed25519),用身份服务的公钥验证 owner 签的东西必须失败。
    const forgedAsShared = `chaxus_session=${ownerCookie.split('=')[1]}`;
    const request = new Request(`${ORIGIN}/api/me`, { headers: { Cookie: forgedAsShared } });
    const userId = await currentUser(request, { AGENTS_KEY: KEY, AUTH_PUBLIC_KEY: env.AUTH_PUBLIC_KEY });
    expect(userId).toBeNull();
  });

  it('通过真实 HTTP 层:带合法 shared cookie 访问 /api/me 应 204', async () => {
    const cookie = await mintSharedCookie('gh:67890');
    const r = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
    expect(r.status).toBe(204);
  });

  it('**首次登录即注册,超过 MAX_USERS 会被 403**,owner 不受这条限制', async () => {
    // 默认上限 20,先把它填满(每个新 gh:id 都是第一次见,会各占一个名额)
    for (let i = 0; i < 20; i++) {
      const cookie = await mintSharedCookie(`gh:fill-${i}`);
      const r = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
      expect(r.status).toBe(204);
    }
    // 第 21 个新账号应该被拒绝
    const overCookie = await mintSharedCookie('gh:one-too-many');
    const over = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: overCookie } });
    expect(over.status).toBe(403);

    // 已经注册过的老账号,再来一次不受影响(不是新注册)
    const again = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: await mintSharedCookie('gh:fill-0') } });
    expect(again.status).toBe(204);

    // owner(共享密钥登录)完全不受这个上限约束
    const ownerCookie = await loginCookie();
    const ownerR = await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: ownerCookie } });
    expect(ownerR.status).toBe(204);
  });

  describe('DELETE /api/account', () => {
    it('没登录应 401', async () => {
      const r = await SELF.fetch(`${ORIGIN}/api/account`, { method: 'DELETE' });
      expect(r.status).toBe(401);
    });

    it('**owner 不能通过这个接口注销** —— owner 不是一个 Directory 账号', async () => {
      const cookie = await loginCookie();
      const r = await SELF.fetch(`${ORIGIN}/api/account`, { method: 'DELETE', headers: { Cookie: cookie } });
      expect(r.status).toBe(400);
    });

    it('**注销之后账号数据和它的 Hub 存储都真的没了**', async () => {
      const cookie = await mintSharedCookie('gh:to-delete');
      // 先让账号存在(/api/me 首次登录即注册),并让它的 Hub 里有点东西可以被清掉
      await SELF.fetch(`${ORIGIN}/api/me`, { headers: { Cookie: cookie } });
      const webSocket = await SELF.fetch(`${ORIGIN}/ws?role=web`, {
        headers: { Upgrade: 'websocket', Cookie: cookie },
      });
      expect(webSocket.status).toBe(101);
      webSocket.webSocket!.accept();

      const del = await SELF.fetch(`${ORIGIN}/api/account`, { method: 'DELETE', headers: { Cookie: cookie } });
      expect(del.status).toBe(200);

      // 账号没了:同一个 cookie 再登录会走"首次注册"这条路(handle 会被重新创建,
      // 但至少不该报"已存在"之类的错——这里直接验证 Directory 里真的查不到这一行了)
      await runInDurableObject(env.DIRECTORY.getByName('directory'), async (_i, state) => {
        const rows = state.storage.sql.exec(`SELECT * FROM users WHERE id = ?`, 'gh:to-delete').toArray();
        expect(rows.length).toBe(0);
      });
      // Hub 存储也被清空了(deleteAll 之后,连表定义都没了)
      await runInDurableObject(env.HUB.getByName('u:gh:to-delete'), async (_i, state) => {
        const tables = state.storage.sql.exec(`SELECT name FROM sqlite_master WHERE type = 'table'`).toArray();
        expect(tables.length).toBe(0);
      });
    });
  });
});

describe('Bearer session auth (native multi-platform clients)', () => {
  it('POST /api/login with token:true returns a signed v1 session without leaking AGENTS_KEY', async () => {
    const r = await SELF.fetch(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: KEY, token: true }),
    });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('set-cookie')).toContain('HttpOnly');
    const body = (await r.json()) as { session: string };
    expect(body.session.startsWith('v1.')).toBe(true);
    expect(body.session).not.toContain(KEY);

    const me = await SELF.fetch(`${ORIGIN}/api/me`, {
      headers: { Authorization: `Bearer ${body.session}` },
    });
    expect(me.status).toBe(204);

    const wsRes = await SELF.fetch(`${ORIGIN}/ws?role=web`, {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${body.session}` },
    });
    expect(wsRes.status).toBe(101);
    wsRes.webSocket!.accept();
    wsRes.webSocket!.close();
  });

  it('rejects raw AGENTS_KEY and forged values in Authorization Bearer', async () => {
    for (const bad of [KEY, 'v1.abc.def', 'not-a-session']) {
      const me = await SELF.fetch(`${ORIGIN}/api/me`, {
        headers: { Authorization: `Bearer ${bad}` },
      });
      expect(me.status).toBe(401);
      const wsRes = await SELF.fetch(`${ORIGIN}/ws?role=web`, {
        headers: { Upgrade: 'websocket', Authorization: `Bearer ${bad}` },
      });
      expect(wsRes.status).toBe(401);
    }
  });
});
