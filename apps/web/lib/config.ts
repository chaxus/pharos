/**
 * 网页端配置 —— 跨域部署：网页（静态托管）与中转（云端 VPS）是不同 host。
 *
 * 身份走标准 SPA + API 那套：去 IdP 登录拿 JWT → 连 WS 用 `?token=`（浏览器给 WebSocket
 * 设不了自定义 header）、调 API 用 `Authorization: Bearer`。中转本地验签。
 *
 * 三个变量都留空 = 本地开发：走 vite 代理连同源 `/ws` `/me`，中转侧用 TETHER_DEV_USER 免登录。
 */
const env = import.meta.env as {
  VITE_RELAY_URL?: string;
  VITE_OIDC_ISSUER?: string;
  VITE_OIDC_CLIENT_ID?: string;
};

const relayUrl = (env.VITE_RELAY_URL || '').replace(/\/$/, '');

/** WS 基址（wss://…）。未配置时退回当前站点（vite 代理场景）。 */
function wsBase(): string {
  if (relayUrl) return relayUrl.replace(/^http/, 'ws');
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
}

/** HTTP 基址（https://…）。未配置时为空串 = 相对路径，同源。 */
function httpBase(): string {
  return relayUrl ? relayUrl.replace(/^ws/, 'http') : '';
}

const issuer = (env.VITE_OIDC_ISSUER || '').replace(/\/$/, '');
const clientId = env.VITE_OIDC_CLIENT_ID || '';

export const config = {
  relayWs: wsBase(),
  relayHttp: httpBase(),
  /** null = 未配置 IdP（本地开发靠中转的 TETHER_DEV_USER）。 */
  oidc: issuer && clientId ? { issuer, clientId } : null,
} as const;

/** 拼中转的 HTTP 端点：跨域时带上绝对基址，同源时保持相对路径。 */
export function relayApi(path: string): string {
  return `${config.relayHttp}${path}`;
}
