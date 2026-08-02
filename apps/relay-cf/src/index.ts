/**
 * tether Worker 入口 —— 鉴权 + 路由,重活都在 Hub(DO)里。
 *
 * 路由:
 *   POST /api/login            {key} → HttpOnly cookie(网页登录一次,之后 WS/预览都靠它)
 *   GET  /api/me               已登录? 204 : 401
 *   GET  /ws?role=web          浏览器 WS(cookie 鉴权)
 *   GET  /ws?role=cli          设备 CLI WS(密钥在 x-tether-key header;设备无浏览器没 cookie。
 *                               不走查询串:URL 会进 CF 请求日志,header 不会)
 *   ANY  /p/:device/:port/*    dev server 预览隧道(cookie 鉴权)
 *   其余                        静态资源;未命中且 Referer 来自 /p/ 时按预览隧道兜底
 *                               (dev server 页面里的绝对路径资源就是这样被接住的)
 *
 * 鉴权 = 单一共享密钥 TETHER_KEY(自用产品,见 changelog/2026-08-02-pivot-to-cloudflare §2.3)。
 */
import { Hub, type Env } from './hub.ts';
export { Hub };

const COOKIE = 'tether_key';
const PREVIEW_RE = /^\/p\/([^/]+)\/(\d{2,5})(\/.*)?$/;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.TETHER_KEY) return new Response('TETHER_KEY 未配置', { status: 500 });
    const url = new URL(request.url);

    if (url.pathname === '/api/login' && request.method === 'POST') return login(request, env);
    if (url.pathname === '/api/me') return authed(request, env) ? new Response(null, { status: 204 }) : deny();

    if (url.pathname === '/ws') return ws(request, env, url);

    const preview = url.pathname.match(PREVIEW_RE);
    if (preview) {
      if (!authed(request, env)) return deny();
      return tunnel(request, env, preview[1]!, Number(preview[2]!), (preview[3] ?? '/') + url.search);
    }

    // 预览页面里的绝对路径请求(/assets/x.js、/@vite/client…)靠 Referer 找回归属
    const ref = request.headers.get('Referer');
    if (ref) {
      const refMatch = new URL(ref).pathname.match(PREVIEW_RE);
      if (refMatch && authed(request, env)) {
        return tunnel(request, env, refMatch[1]!, Number(refMatch[2]!), url.pathname + url.search);
      }
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

function authed(request: Request, env: Env): boolean {
  const cookie = request.headers.get('Cookie') ?? '';
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return !!m && safeEqual(decodeURIComponent(m[1]!), env.TETHER_KEY);
}

/** 常数时间比较,防密钥被计时侧信道逐字符猜出。 */
function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i]! ^ bb[i]!;
  return diff === 0;
}

async function login(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { key?: string } | null;
  // 密钥对就放行,**限流不拦正确密钥**:否则谁都能靠狂发错误请求把主人锁在门外
  // (第一版就是先查限流再验密钥,自测时把自己锁了 10 分钟,是真的 DoS 面)。
  if (!body?.key || !safeEqual(body.key, env.TETHER_KEY)) {
    await hub(env).noteLoginFailure();
    // 失败且已超阈值:回 429,让自动化爆破工具退避
    if (await hub(env).isLoginBlocked()) {
      return new Response('too many attempts', { status: 429, headers: { 'retry-after': '600' } });
    }
    return deny();
  }
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return new Response(null, {
    status: 204,
    headers: {
      'Set-Cookie': `${COOKIE}=${encodeURIComponent(body.key)}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=31536000`,
    },
  });
}

function ws(request: Request, env: Env, url: URL): Response | Promise<Response> {
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
  const role = url.searchParams.get('role');
  const headers = new Headers(request.headers);
  if (role === 'cli') {
    if (!safeEqual(request.headers.get('x-tether-key') ?? '', env.TETHER_KEY)) return deny();
    headers.delete('x-tether-key'); // 验完就丢,不带进 DO
    headers.set('x-tether-role', 'cli');
    headers.set('x-tether-device', url.searchParams.get('device') ?? 'unknown');
    headers.set('x-tether-name', url.searchParams.get('name') ?? '');
  } else {
    if (!authed(request, env)) return deny();
    headers.set('x-tether-role', 'web');
  }
  return hub(env).fetch(new Request(request.url, { headers }));
}

async function tunnel(request: Request, env: Env, deviceId: string, port: number, path: string): Promise<Response> {
  const headers: Record<string, string> = {};
  for (const [k, v] of request.headers) {
    // Host/Cookie 不透传:目标是本机 dev server,带过去只会捣乱/泄漏
    if (!/^(host|cookie|cf-|x-forwarded-)/i.test(k)) headers[k] = v;
  }
  let bodyB64: string | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    bodyB64 = b64(new Uint8Array(await request.arrayBuffer()));
  }
  let res: { status: number; headers: Record<string, string>; bodyB64: string };
  try {
    res = await hub(env).tunnel(deviceId, port, request.method, path, headers, bodyB64);
  } catch {
    return new Response('预览隧道超时(设备在线吗?端口对吗?)', { status: 504 });
  }
  const out = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    // CLI 侧 fetch 已解压;长度以实际 body 为准
    if (/^(content-encoding|content-length|transfer-encoding|connection)$/i.test(k)) continue;
    // 相对重定向补回预览前缀,否则会跳出 /p/ 命名空间
    if (k.toLowerCase() === 'location' && v.startsWith('/')) {
      out.set(k, `/p/${deviceId}/${port}${v}`);
      continue;
    }
    out.append(k, v);
  }
  return new Response(unb64(res.bodyB64), { status: res.status, headers: out });
}

function hub(env: Env): DurableObjectStub<Hub> {
  return env.HUB.getByName('hub');
}

function deny(): Response {
  return new Response('unauthorized', { status: 401 });
}

function b64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
