/**
 * HTTP client helpers for Pharos Relay account, SSO config, device pairing,
 * and built-in sub-account management APIs.
 *
 * Works across both Web (HttpOnly cookie via `credentials: 'include'`) and
 * native nsh targets (`Authorization: Bearer <v1.session>`).
 */

export interface RelayAuthConfig {
  githubAuthUrl: string | null;
  googleAuthUrl: string | null;
}

export interface MeInfo {
  userId: string;
  isOwner: boolean;
}

export interface PairedDeviceInfo {
  id: string;
  name: string;
  createdAt: number;
  lastSeen: number | null;
}

export interface PairingCodeInfo {
  userCode: string;
  deviceName: string;
  originIp: string | null;
  status: 'pending' | 'approved' | 'denied' | 'claimed';
  expiresAt: number;
}

export interface SubAccountInfo {
  id: string;
  userId: string;
  handle: string;
  createdAt: number;
  deviceCount: number;
}

export interface CreatedSubAccountInfo extends SubAccountInfo {
  key: string;
}

function cleanOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, '');
}

export interface BrowserLocation {
  origin?: string;
  hostname?: string;
  port?: string;
  href?: string;
}

export function parseUrlLocation(rawUrl: string | null | undefined): BrowserLocation | null {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return null;
  try {
    const u = new URL(rawUrl);
    return { origin: u.origin, hostname: u.hostname, port: u.port, href: u.href };
  } catch {
    return null;
  }
}

export function browserLocation(fallbackUrl?: string | null): BrowserLocation | null {
  const loc = (globalThis as { location?: BrowserLocation }).location;
  if (loc && typeof loc === 'object' && loc.origin && /^https?:\/\//i.test(loc.origin)) return loc;
  return parseUrlLocation(fallbackUrl);
}

/**
 * Default relay origin:
 * - On deployed Web (same-origin HTTPS or non-dev port), use `location.origin`
 *   so zero configuration is required.
 * - On local `nsh run --target web` dev server (`:8790`) or native targets, fall
 *   back to `http://127.0.0.1:8787`.
 */
export function defaultRelayOrigin(loc?: BrowserLocation | null, fallbackUrl?: string | null): string {
  const source = loc !== undefined ? loc : browserLocation(fallbackUrl);
  const origin = source?.origin;
  if (origin && /^https?:\/\//.test(origin)) {
    const isLocalDevWeb =
      (source?.hostname === '127.0.0.1' || source?.hostname === 'localhost') && source?.port === '8790';
    if (!isLocalDevWeb) return cleanOrigin(origin);
  }
  return 'http://127.0.0.1:8787';
}

export function authHeaders(sessionToken: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  return headers;
}

export interface MagicLinkParams {
  code: string;
  origin?: string;
}

/** Extract a one-time magic login code from `https://…/?magic=phm_…` or `pharos://magic?origin=…&code=phm_…`. */
export function extractMagicLink(rawUrl: string | null | undefined): MagicLinkParams | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'pharos:' && u.hostname === 'magic') {
      const code = u.searchParams.get('code')?.trim() ?? '';
      const targetOrigin = u.searchParams.get('origin')?.trim() ?? '';
      if (code.startsWith('phm_')) {
        return { code, ...(targetOrigin ? { origin: cleanOrigin(targetOrigin) } : {}) };
      }
      return null;
    }
    const magic = u.searchParams.get('magic')?.trim() ?? '';
    if (magic.startsWith('phm_')) {
      return { code: magic, origin: cleanOrigin(u.origin) };
    }
    return null;
  } catch {
    return null;
  }
}

export interface RedeemedSession {
  session: string;
  userId: string;
  isOwner: boolean;
}

export async function redeemMagicCode(origin: string, code: string): Promise<RedeemedSession> {
  const res = await fetch(`${cleanOrigin(origin)}/api/login/redeem`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: code.trim(), token: true }),
  });
  if (!res.ok) {
    throw new Error(
      res.status === 429 ? 'Too many attempts — try again later.' : 'Sign-in link expired or already used.',
    );
  }
  const data = (await res.json()) as Partial<RedeemedSession>;
  if (!data.session) throw new Error('Relay returned an empty session.');
  return { session: data.session, userId: data.userId ?? 'owner', isOwner: data.isOwner === true };
}

export async function fetchRelayConfig(origin: string): Promise<RelayAuthConfig> {
  try {
    const res = await fetch(`${cleanOrigin(origin)}/api/config`);
    if (!res.ok) return { githubAuthUrl: null, googleAuthUrl: null };
    const data = (await res.json()) as Partial<RelayAuthConfig>;
    return {
      githubAuthUrl: typeof data.githubAuthUrl === 'string' ? data.githubAuthUrl : null,
      googleAuthUrl: typeof data.googleAuthUrl === 'string' ? data.googleAuthUrl : null,
    };
  } catch {
    return { githubAuthUrl: null, googleAuthUrl: null };
  }
}

export async function fetchMeInfo(origin: string, sessionToken = ''): Promise<MeInfo | null> {
  try {
    const res = await fetch(`${cleanOrigin(origin)}/api/me?info=1`, {
      credentials: 'include',
      headers: authHeaders(sessionToken),
    });
    if (res.status === 200) {
      const data = (await res.json()) as Partial<MeInfo>;
      if (typeof data.userId === 'string') {
        return { userId: data.userId, isOwner: data.isOwner === true };
      }
    }
    if (res.status === 204) return { userId: 'owner', isOwner: true };
    return null;
  } catch {
    return null;
  }
}

export async function listPairedDevices(origin: string, sessionToken: string): Promise<PairedDeviceInfo[]> {
  const res = await fetch(`${cleanOrigin(origin)}/api/devices`, {
    credentials: 'include',
    headers: authHeaders(sessionToken),
  });
  if (!res.ok) throw new Error(`Failed to load devices (${res.status})`);
  const data = (await res.json()) as { devices?: PairedDeviceInfo[] };
  return data.devices ?? [];
}

export async function revokePairedDevice(origin: string, sessionToken: string, deviceId: string): Promise<void> {
  const res = await fetch(`${cleanOrigin(origin)}/api/devices/${encodeURIComponent(deviceId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: authHeaders(sessionToken),
  });
  if (!res.ok) throw new Error(`Failed to revoke device (${res.status})`);
}

export async function lookupPairingCode(origin: string, sessionToken: string, code: string): Promise<PairingCodeInfo> {
  const res = await fetch(`${cleanOrigin(origin)}/api/pairing?code=${encodeURIComponent(code.trim())}`, {
    credentials: 'include',
    headers: authHeaders(sessionToken),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Pairing code lookup failed (${res.status})`);
  }
  return (await res.json()) as PairingCodeInfo;
}

export async function decidePairingCode(
  origin: string,
  sessionToken: string,
  code: string,
  approve: boolean,
): Promise<void> {
  const res = await fetch(`${cleanOrigin(origin)}/api/pairing/decide`, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(sessionToken, { 'content-type': 'application/json' }),
    body: JSON.stringify({ code: code.trim(), approve }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Pairing decision failed (${res.status})`);
  }
}

export async function listSubAccounts(origin: string, sessionToken: string): Promise<SubAccountInfo[]> {
  const res = await fetch(`${cleanOrigin(origin)}/api/accounts`, {
    credentials: 'include',
    headers: authHeaders(sessionToken),
  });
  if (!res.ok) throw new Error(`Failed to load sub-accounts (${res.status})`);
  const data = (await res.json()) as { accounts?: SubAccountInfo[] };
  return data.accounts ?? [];
}

export async function createSubAccountApi(
  origin: string,
  sessionToken: string,
  handle: string,
): Promise<CreatedSubAccountInfo> {
  const res = await fetch(`${cleanOrigin(origin)}/api/accounts`, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(sessionToken, { 'content-type': 'application/json' }),
    body: JSON.stringify({ handle: handle.trim() }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(err?.error || `Failed to create sub-account (${res.status})`);
  }
  return (await res.json()) as CreatedSubAccountInfo;
}

export async function deleteSubAccountApi(origin: string, sessionToken: string, userId: string): Promise<void> {
  const res = await fetch(`${cleanOrigin(origin)}/api/accounts/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    credentials: 'include',
    headers: authHeaders(sessionToken),
  });
  if (!res.ok) throw new Error(`Failed to delete sub-account (${res.status})`);
}

export interface MintedMagicLink {
  code: string;
  url: string;
  expiresIn: number;
}

export async function mintMagicLinkApi(origin: string, sessionToken: string): Promise<MintedMagicLink> {
  const res = await fetch(`${cleanOrigin(origin)}/api/login/magic`, {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(sessionToken),
  });
  if (!res.ok) throw new Error(`Failed to generate sign-in link (${res.status})`);
  return (await res.json()) as MintedMagicLink;
}

export interface PushVapidStatus {
  configured: boolean;
  publicKey: string | null;
}

export async function fetchPushVapid(origin: string, sessionToken: string): Promise<PushVapidStatus> {
  try {
    const res = await fetch(`${cleanOrigin(origin)}/api/push/vapid`, {
      credentials: 'include',
      headers: authHeaders(sessionToken),
    });
    if (!res.ok) return { configured: false, publicKey: null };
    const data = (await res.json()) as Partial<PushVapidStatus>;
    return { configured: data.configured === true, publicKey: data.publicKey ?? null };
  } catch {
    return { configured: false, publicKey: null };
  }
}
