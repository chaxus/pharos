/**
 * Who is asking.
 *
 * Two identities can prove themselves here, and the rest of the Worker cannot tell which
 * kind it got — both resolve to a plain userId string before anything else runs, which is
 * the point: dispatch, storage and routing are written once, against a userId, not against
 * "owner or account".
 *
 *   - **OWNER**, proven by the shared `AGENTS_KEY`. This is what keeps a fork deployable
 *     with one command: no identity provider to register, no account system to run. The
 *     browser doesn't hold the key itself — the cookie is a session *derived* from it
 *     (HMAC), so anything that reads the cookie learns identity and nothing more; the key
 *     stays a device credential.
 *   - **`gh:<id>`**, proven by a session the shared identity service (`chaxus/auth`) signed
 *     with Ed25519. Verifying it needs only a public key — `AUTH_PUBLIC_KEY`, unset by
 *     default, which is what keeps this mode off unless a deployment opts in. See
 *     `changelog/2026-08-09-github-login-cli-pairing.md` for why a second service holds the
 *     private key instead of this one: a shared HMAC secret handed to every consumer would
 *     let a single compromised consumer forge sessions for every other one.
 *
 * Both cookies use the same `v1.<payload>.<sig>` shape (payload `<userId>.<expiryMs>`) —
 * only the signature algorithm and the cookie they travel in differ — so the parsing half
 * of this file is shared and only `verifyOwner`/`verifyShared` differ.
 */

/** The identity `AGENTS_KEY` proves. Never a real user id. */
export const OWNER = 'owner';

const COOKIE = 'agents_session';
/** Pre-rename cookie, holding the raw key. Deleted on sight — see clearLegacy. */
const LEGACY_COOKIE = 'agents_key';
/**
 * The shared identity service's cookie. Deliberately a different name from COOKIE: that one
 * is host-only (this Worker signs and reads it itself); this one is `Domain=.<parent>` and
 * shared with every other consumer, so it needs its own name to avoid the two ever being
 * confused for each other in this file or a future one.
 */
const SHARED_COOKIE = 'chaxus_session';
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

/** Split `v1.<payload>.<sig>` into its raw bytes, or null if the shape is wrong. Shared by both verifiers. */
function splitSigned(value: string): { payloadBytes: Uint8Array; sigBytes: Uint8Array } | null {
  if (!value.startsWith(PREFIX)) return null;
  const [rawPayload, rawSig] = value.slice(PREFIX.length).split('.');
  if (!rawPayload || !rawSig) return null;
  const payloadBytes = unb64url(rawPayload);
  const sigBytes = unb64url(rawSig);
  if (!payloadBytes || !sigBytes) return null;
  return { payloadBytes, sigBytes };
}

/** Decode `<userId>.<expiryMs>` and check it hasn't expired. Shared by both verifiers. */
function decodePayload(payloadBytes: Uint8Array, now: number): string | null {
  const payload = new TextDecoder().decode(payloadBytes);
  const at = payload.lastIndexOf('.');
  if (at < 1) return null;
  const userId = payload.slice(0, at);
  const expiry = Number(payload.slice(at + 1));
  if (!Number.isFinite(expiry) || expiry <= now) return null;
  return userId;
}

/**
 * Verify an owner session and return the identity it carries, or null.
 *
 * Everything unexpected returns null rather than throwing: this runs on every request,
 * including ones crafted to see what a malformed cookie does.
 */
export async function readSession(secret: string, value: string, now = Date.now()): Promise<string | null> {
  const split = splitSigned(value);
  if (!split) return null;
  const key = await signingKey(secret);
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, split.payloadBytes));
  if (!safeEqual(b64url(expected), b64url(split.sigBytes))) return null;
  return decodePayload(split.payloadBytes, now);
}

/** Import once per isolate, not once per request — the key is a constant for the life of the deployment. */
let authPublicKey: Promise<CryptoKey> | null = null;
function importAuthPublicKey(base64: string): Promise<CryptoKey> {
  authPublicKey ??= (async () => {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return crypto.subtle.importKey('raw', bytes, { name: 'Ed25519' }, false, ['verify']);
  })();
  return authPublicKey;
}

/**
 * Verify a session the identity service signed. Same error-shape discipline as readSession —
 * with one extra wrinkle HMAC never had: `crypto.subtle.verify` for Ed25519 *throws* on a
 * structurally malformed signature (wrong byte length) instead of returning false. HMAC
 * verification here is hand-rolled (sign + compare), so it was never exposed to this; Ed25519
 * goes through the primitive directly, so a request carrying a forged or truncated signature
 * would otherwise 500 instead of 401. Caught here, not fixed upstream, because throwing on
 * malformed input is the primitive's documented behaviour, not a bug in it.
 */
async function readSharedSession(publicKeyB64: string, value: string, now = Date.now()): Promise<string | null> {
  const split = splitSigned(value);
  if (!split) return null;
  const key = await importAuthPublicKey(publicKeyB64);
  try {
    const ok = await crypto.subtle.verify({ name: 'Ed25519' }, key, split.sigBytes, split.payloadBytes);
    if (!ok) return null;
  } catch {
    return null;
  }
  return decodePayload(split.payloadBytes, now);
}

function cookieValue(request: Request, name: string): string | null {
  const cookie = request.headers.get('Cookie') ?? '';
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? decodeURIComponent(m[1]!) : null;
}

/**
 * The signed-in user, or null. The only way the Worker learns who is asking.
 *
 * Checks the owner cookie first: it is host-only and cheaper to verify (HMAC vs Ed25519), and
 * a deployment with AUTH_PUBLIC_KEY unset never has a shared cookie to find anyway. A browser
 * could in principle carry both (owner login on one tab, GitHub sign-in on another, same
 * profile) — owner wins arbitrarily in that case, which is fine: neither session can act as
 * the other, so nothing is gained or lost by the order beyond which one a rare double-login
 * happens to hit.
 */
export async function currentUser(
  request: Request,
  env: { AGENTS_KEY: string; AUTH_PUBLIC_KEY?: string },
): Promise<string | null> {
  const owner = cookieValue(request, COOKIE);
  if (owner) {
    const userId = await readSession(env.AGENTS_KEY, owner);
    if (userId) return userId;
  }
  if (env.AUTH_PUBLIC_KEY) {
    const shared = cookieValue(request, SHARED_COOKIE);
    if (shared) return readSharedSession(env.AUTH_PUBLIC_KEY, shared);
  }
  return null;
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
