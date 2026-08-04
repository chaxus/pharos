/**
 * 鉴权矩阵 —— 这是整个项目最不能错的地方(见根 CLAUDE.md 安全红线)。
 *
 * 覆盖三条入口:HTTP API、网页 WS、设备 CLI WS,外加预览隧道。
 * 每条都要验"没凭据进不来"和"有凭据进得来"两侧。
 */
import { SELF, env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';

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
