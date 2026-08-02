/**
 * OIDC 登录（Authorization Code + PKCE，public client，无 client secret）。
 *
 * 为什么手写而不是拉 oidc-client-ts：这里只需要一个 IdP、一条 flow、一个 token，
 * 库的 90% 是我们用不到的（silent renew iframe、多 provider、session monitor）。
 *
 * ⚠️ 用 **id_token** 作为调中转的凭据，不是 access_token：
 *   id_token 在 OIDC 规范里**必然**是 JWT 且 `aud` = client id，任何标准 IdP 都一致；
 *   access_token 的格式是**厂商自定**（可能是不透明串），那样中转就没法本地验签，
 *   "IdP 不在热路径"这条设计就塌了（见 changelog/2026-08-01-deployment-and-idp §5）。
 *   代价：id_token 语义上是"给客户端看的身份证明"而非"访问凭据"。单应用场景下可接受。
 *
 * 存储：token 放 localStorage（刷新页面不掉线）；PKCE verifier/state 放 sessionStorage
 * （一次性、跨标签页不共享）。过期就重新登录，不做 refresh token（public client 存
 * refresh token 收益不抵风险）。
 */

import { config } from '@/lib/config';

const TOKEN_KEY = 'tether.idToken';
const PENDING_KEY = 'tether.oidc.pending';
const DISCOVERY_KEY = 'tether.oidc.discovery';

interface Discovery {
  authorization_endpoint: string;
  token_endpoint: string;
}

interface Pending {
  verifier: string;
  state: string;
  redirectUri: string;
}

interface Stored {
  token: string;
  expiresAt: number; // 秒级 epoch
  sub: string;
  label: string;
}

/** 是否配了 IdP。false = 本地开发模式（中转用 TETHER_DEV_USER 放行）。 */
export function isConfigured(): boolean {
  return config.oidc !== null;
}

// ── PKCE 原语 ──────────────────────────────────────────────────────────────
function randomUrlSafe(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64Url(buf);
}

function base64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function challengeOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(digest);
}

// ── 发现文档 ───────────────────────────────────────────────────────────────
async function discover(): Promise<Discovery> {
  const cached = sessionStorage.getItem(DISCOVERY_KEY);
  if (cached) return JSON.parse(cached) as Discovery;

  const issuer = config.oidc?.issuer;
  if (!issuer) throw new Error('未配置 VITE_OIDC_ISSUER');
  const r = await fetch(`${issuer}/.well-known/openid-configuration`);
  if (!r.ok) throw new Error(`拉 OIDC 发现文档失败：${r.status}`);
  const d = (await r.json()) as Discovery;
  sessionStorage.setItem(DISCOVERY_KEY, JSON.stringify(d));
  return d;
}

// ── token 读写 ─────────────────────────────────────────────────────────────
/** 解 JWT 载荷（**不验签** —— 验签是中转的活，这里只为读 exp/sub 做 UI）。 */
function decodePayload(jwt: string): Record<string, unknown> | null {
  const part = jwt.split('.')[1];
  if (!part) return null;
  try {
    const b64 = part
      .replace(/-/g, '+')
      .replace(/_/g, '/')
      .padEnd(Math.ceil(part.length / 4) * 4, '=');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function load(): Stored | null {
  const raw = localStorage.getItem(TOKEN_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Stored;
    // 留 30s 余量，避免"本地没过期、到中转就过期了"。
    if (s.expiresAt - 30 <= Date.now() / 1000) {
      localStorage.removeItem(TOKEN_KEY);
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

/** 当前可用的 token；无/已过期返回 null。 */
export function getToken(): string | null {
  return load()?.token ?? null;
}

/** 当前登录身份（仅用于显示）。 */
export function currentUser(): { sub: string; label: string } | null {
  const s = load();
  return s ? { sub: s.sub, label: s.label } : null;
}

export function logout(): void {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(PENDING_KEY);
}

// ── 登录流程 ───────────────────────────────────────────────────────────────
/** 跳去 IdP 登录（本函数会离开当前页面）。 */
export async function login(): Promise<void> {
  const oidc = config.oidc;
  if (!oidc) throw new Error('未配置 IdP');

  const { authorization_endpoint } = await discover();
  const verifier = randomUrlSafe(32);
  const state = randomUrlSafe(16);
  // 回调回应用根路径；这个 URI 必须在 IdP 的 client redirectURIs 里注册过。
  const redirectUri = location.origin + location.pathname;
  const pending: Pending = { verifier, state, redirectUri };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));

  const q = new URLSearchParams({
    response_type: 'code',
    client_id: oidc.clientId,
    redirect_uri: redirectUri,
    scope: 'openid profile email',
    state,
    code_challenge: await challengeOf(verifier),
    code_challenge_method: 'S256',
  });
  location.assign(`${authorization_endpoint}?${q}`);
}

/**
 * 页面加载时调用：URL 上带 `?code=` 就换 token 并清掉查询串。
 * 返回是否处理了一次回调。IdP 报错（`?error=`）时抛出，交给调用方展示。
 */
export async function completeLoginIfCallback(): Promise<boolean> {
  const params = new URLSearchParams(location.search);
  const err = params.get('error');
  if (err) {
    stripQuery();
    throw new Error(
      `IdP 拒绝登录：${err}${params.get('error_description') ? ` — ${params.get('error_description')}` : ''}`,
    );
  }
  const code = params.get('code');
  if (!code) return false;

  const raw = sessionStorage.getItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  stripQuery();
  if (!raw) throw new Error('登录状态丢失（可能是换了标签页），请重新登录');
  const pending = JSON.parse(raw) as Pending;

  // state 比对：挡 CSRF / 回调重放。
  if (params.get('state') !== pending.state) throw new Error('state 不匹配，登录已中止');

  const oidc = config.oidc;
  if (!oidc) throw new Error('未配置 IdP');
  const { token_endpoint } = await discover();

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: pending.redirectUri,
    client_id: oidc.clientId,
    code_verifier: pending.verifier,
  });
  const r = await fetch(token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!r.ok) throw new Error(`换 token 失败：${r.status} ${await r.text()}`);
  const tok = (await r.json()) as { id_token?: string };
  if (!tok.id_token) throw new Error('IdP 没返回 id_token（检查 scope 是否含 openid）');

  const payload = decodePayload(tok.id_token);
  const exp = typeof payload?.exp === 'number' ? payload.exp : 0;
  if (!exp) throw new Error('id_token 缺少 exp');
  const sub = typeof payload?.sub === 'string' ? payload.sub : '';
  const label =
    (typeof payload?.email === 'string' && payload.email) ||
    (typeof payload?.preferred_username === 'string' && payload.preferred_username) ||
    (typeof payload?.name === 'string' && payload.name) ||
    sub;

  const stored: Stored = { token: tok.id_token, expiresAt: exp, sub, label };
  localStorage.setItem(TOKEN_KEY, JSON.stringify(stored));
  return true;
}

/** 把 `?code=…&state=…` 从地址栏抹掉，避免刷新时重复兑换、也别留在历史里。 */
function stripQuery(): void {
  history.replaceState(null, '', location.origin + location.pathname + location.hash);
}
