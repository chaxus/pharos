/**
 * Who is asking — and, once multi-tenant lands, which tenant they are.
 *
 * Today there is exactly one identity, OWNER, proven by the shared AGENTS_KEY. The point of
 * this file is that **the rest of the Worker no longer knows that**: it asks for a userId and
 * routes on it, so adding real accounts changes this file and nothing else.
 *
 * The browser no longer holds AGENTS_KEY. It used to: the cookie *was* the key, which meant
 * anything that could read it — a shared machine, a stray extension, an XSS on a future
 * settings page — walked away with the credential that also connects devices. Now it holds a
 * signed session that proves identity and nothing more; the key stays a device credential.
 *
 * The signing key is derived from AGENTS_KEY rather than configured separately, because a
 * second required secret would break the one thing this project refuses to break: a fork
 * deploys with one command. Rotating AGENTS_KEY invalidates every session, which is the
 * behaviour you want from a rotation anyway.
 */

/** The only identity that exists before accounts land. Never a real user id. */
export const OWNER = 'owner';

const COOKIE = 'agents_session';
/** Pre-rename cookie, holding the raw key. Deleted on sight — see clearLegacy. */
const LEGACY_COOKIE = 'agents_key';
/** Version prefix, so a stored value from an older scheme can never be mistaken for a valid one. */
const PREFIX = 'v1.';
const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
/** Domain separation: this HMAC key must never coincide with one derived for another purpose. */
const KEY_LABEL = 'agents:session:v1';

/** Constant-time compare, so a value cannot be guessed a character at a time. */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i]! ^ bb[i]!;
  return diff === 0;
}

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

async function signingKey(secret: string): Promise<CryptoKey> {
  const material = new TextEncoder().encode(`${KEY_LABEL}:${secret}`);
  const digest = await crypto.subtle.digest('SHA-256', material);
  return crypto.subtle.importKey('raw', digest, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
}

/** `v1.<payload>.<sig>` — payload is `<userId>.<expiryMs>`. */
export async function mintSession(secret: string, userId: string, now = Date.now()): Promise<string> {
  const payload = `${userId}.${now + SESSION_TTL_MS}`;
  const key = await signingKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${PREFIX}${b64url(new TextEncoder().encode(payload))}.${b64url(new Uint8Array(sig))}`;
}

/**
 * Verify a session value and return the identity it carries, or null.
 *
 * Everything unexpected returns null rather than throwing: this runs on every request,
 * including ones crafted to see what a malformed cookie does.
 */
export async function readSession(secret: string, value: string, now = Date.now()): Promise<string | null> {
  if (!value.startsWith(PREFIX)) return null;
  const [rawPayload, rawSig] = value.slice(PREFIX.length).split('.');
  if (!rawPayload || !rawSig) return null;
  const payloadBytes = unb64url(rawPayload);
  const sigBytes = unb64url(rawSig);
  if (!payloadBytes || !sigBytes) return null;

  const key = await signingKey(secret);
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, payloadBytes));
  if (!safeEqual(b64url(expected), b64url(sigBytes))) return null;

  const payload = new TextDecoder().decode(payloadBytes);
  const at = payload.lastIndexOf('.');
  if (at < 1) return null;
  const userId = payload.slice(0, at);
  const expiry = Number(payload.slice(at + 1));
  if (!Number.isFinite(expiry) || expiry <= now) return null;
  return userId;
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get('Cookie') ?? '';
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]!) : null;
}

/** The signed-in user, or null. The only way the Worker learns who is asking. */
export async function currentUser(request: Request, env: { AGENTS_KEY: string }): Promise<string | null> {
  const raw = cookieValue(request, COOKIE);
  return raw ? readSession(env.AGENTS_KEY, raw) : null;
}

/** True when a browser is carrying the pre-signing cookie, which held the key in the clear. */
export function hasLegacyCookie(request: Request): boolean {
  return cookieValue(request, LEGACY_COOKIE) !== null;
}

export function sessionCookie(value: string, secure: boolean): string {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return `${COOKIE}=${value}; HttpOnly${secure ? '; Secure' : ''}; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

/**
 * Expire the old cookie the moment we see one.
 *
 * Left alone it would sit in the browser holding AGENTS_KEY in the clear for up to a year —
 * the exact exposure this change exists to remove. Signing new sessions is only half the fix
 * if the old credential is still lying around.
 */
export function clearLegacyCookie(secure: boolean): string {
  return `${LEGACY_COOKIE}=; HttpOnly${secure ? '; Secure' : ''}; SameSite=Lax; Path=/; Max-Age=0`;
}
