/**
 * Zero-dependency WebAuthn Passkey (Face ID / Touch ID) registration & sign-in
 * backed by the existing Directory Durable Object and native Web Crypto (ES256 / P-256).
 */
import type { Env } from './env.ts';
import { mintSession, sessionCookie } from './auth.ts';

const dir = (env: Env) => env.DIRECTORY.getByName('directory');

const te = new TextEncoder();
const td = new TextDecoder();

function json(value: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8' });
  if (extraHeaders) new Headers(extraHeaders).forEach((v, k) => headers.append(k, v));
  return new Response(JSON.stringify(value), { status, headers });
}

export function toB64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromB64Url(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Convert ASN.1 DER ECDSA signature (used by WebAuthn) to raw 64-byte IEEE P1363 for Web Crypto. */
export function derToP1363(der: Uint8Array): Uint8Array | null {
  if (der.length === 64) return der;
  if (der.length < 8 || der[0] !== 0x30) return null;
  let pos = 2;
  if (der[1]! & 0x80) pos += der[1]! & 0x7f;
  if (der[pos] !== 0x02) return null;
  const rLen = der[pos + 1]!;
  const rStart = pos + 2;
  pos = rStart + rLen;
  if (der[pos] !== 0x02) return null;
  const sLen = der[pos + 1]!;
  const sStart = pos + 2;
  if (sStart + sLen > der.length) return null;
  const out = new Uint8Array(64);
  const copyPad = (src: Uint8Array, dstOffset: number) => {
    let start = 0;
    while (start < src.length && src[start] === 0 && src.length - start > 32) start++;
    const slice = src.subarray(start);
    if (slice.length > 32) return false;
    out.set(slice, dstOffset + (32 - slice.length));
    return true;
  };
  if (!copyPad(der.subarray(rStart, rStart + rLen), 0)) return null;
  if (!copyPad(der.subarray(sStart, sStart + sLen), 32)) return null;
  return out;
}

function randomChallenge(): string {
  return toB64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export async function passkeyRegisterOptions(env: Env, url: URL, userId: string): Promise<Response> {
  const challenge = randomChallenge();
  await dir(env).savePasskeyChallenge(challenge, 'register', userId);
  const existing = await dir(env).listPasskeys(userId);
  return json({
    challenge,
    rp: { name: 'Pharos', id: url.hostname },
    user: { id: toB64Url(te.encode(userId)), name: userId, displayName: userId === 'owner' ? 'Pharos Owner' : userId },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
    excludeCredentials: existing.map((k) => ({ type: 'public-key', id: k.credentialId })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
    timeout: 60_000,
  });
}

export async function passkeyRegisterVerify(request: Request, env: Env, url: URL, userId: string): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    credentialId?: string;
    publicKeySpki?: string;
    clientDataJSON?: string;
    label?: string;
  } | null;
  if (!body?.credentialId || !body.publicKeySpki || !body.clientDataJSON) {
    return json({ error: 'credentialId, publicKeySpki, and clientDataJSON are required' }, 400);
  }
  let clientData: { type?: string; challenge?: string; origin?: string };
  try {
    clientData = JSON.parse(td.decode(fromB64Url(body.clientDataJSON))) as typeof clientData;
  } catch {
    return json({ error: 'invalid clientDataJSON' }, 400);
  }
  if (clientData.type !== 'webauthn.create' || clientData.origin !== url.origin || !clientData.challenge) {
    return json({ error: 'clientData mismatch' }, 400);
  }
  const consumed = await dir(env).consumePasskeyChallenge(clientData.challenge, 'register');
  if (!consumed || consumed.userId !== userId) return json({ error: 'challenge invalid or expired' }, 400);

  // Validate SPKI key imports cleanly as P-256 ECDSA before storing.
  try {
    const spki = fromB64Url(body.publicKeySpki);
    await crypto.subtle.importKey(
      'spki',
      spki.buffer.slice(spki.byteOffset, spki.byteOffset + spki.byteLength) as ArrayBuffer,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
  } catch {
    return json({ error: 'unsupported public key (expected ES256 / P-256 SPKI)' }, 400);
  }

  const label = (body.label ?? '').trim() || 'Passkey';
  await dir(env).addPasskey(body.credentialId, userId, body.publicKeySpki, label);
  return json({ ok: true, credentialId: body.credentialId, label }, 201);
}

export async function passkeyLoginOptions(env: Env, url: URL): Promise<Response> {
  const challenge = randomChallenge();
  await dir(env).savePasskeyChallenge(challenge, 'login', null);
  return json({ challenge, rpId: url.hostname, userVerification: 'preferred', timeout: 60_000 });
}

export async function passkeyLoginVerify(request: Request, env: Env, url: URL): Promise<Response> {
  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  const body = (await request.json().catch(() => null)) as {
    credentialId?: string;
    authenticatorData?: string;
    clientDataJSON?: string;
    signature?: string;
  } | null;
  if (!body?.credentialId || !body.authenticatorData || !body.clientDataJSON || !body.signature) {
    return json({ error: 'missing WebAuthn assertion fields' }, 400);
  }

  let clientData: { type?: string; challenge?: string; origin?: string };
  let clientDataBytes: Uint8Array;
  try {
    clientDataBytes = fromB64Url(body.clientDataJSON);
    clientData = JSON.parse(td.decode(clientDataBytes)) as typeof clientData;
  } catch {
    return json({ error: 'invalid clientDataJSON' }, 400);
  }
  if (clientData.type !== 'webauthn.get' || clientData.origin !== url.origin || !clientData.challenge) {
    return json({ error: 'clientData mismatch' }, 400);
  }

  const consumed = await dir(env).consumePasskeyChallenge(clientData.challenge, 'login');
  if (!consumed) {
    if ((await env.LIMITER.getByName(`pk:${ip}`).note()) !== 'ok') return json({ error: 'too many attempts' }, 429);
    return json({ error: 'challenge invalid or expired' }, 401);
  }

  const stored = await dir(env).getPasskey(body.credentialId);
  if (!stored) {
    if ((await env.LIMITER.getByName(`pk:${ip}`).note()) !== 'ok') return json({ error: 'too many attempts' }, 429);
    return json({ error: 'unknown passkey' }, 401);
  }

  const authData = fromB64Url(body.authenticatorData);
  if (authData.length < 37) return json({ error: 'invalid authenticatorData' }, 400);
  const expectedRpHash = await sha256(te.encode(url.hostname));
  if (!equalBytes(authData.subarray(0, 32), expectedRpHash)) return json({ error: 'rpIdHash mismatch' }, 401);
  const flags = authData[32]!;
  if ((flags & 0x01) === 0) return json({ error: 'user presence flag missing' }, 401);

  const signCount = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0, false);
  if (stored.signCount > 0 && signCount > 0 && signCount <= stored.signCount) {
    return json({ error: 'passkey sign counter did not advance' }, 401);
  }

  const clientHash = await sha256(clientDataBytes);
  const signedPayload = new Uint8Array(authData.length + clientHash.length);
  signedPayload.set(authData, 0);
  signedPayload.set(clientHash, authData.length);

  const sigRaw = derToP1363(fromB64Url(body.signature));
  if (!sigRaw) return json({ error: 'malformed signature' }, 400);

  const spki = fromB64Url(stored.publicKeySpki);
  const key = await crypto.subtle.importKey(
    'spki',
    spki.buffer.slice(spki.byteOffset, spki.byteOffset + spki.byteLength) as ArrayBuffer,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    sigRaw.buffer.slice(sigRaw.byteOffset, sigRaw.byteOffset + sigRaw.byteLength) as ArrayBuffer,
    signedPayload.buffer.slice(
      signedPayload.byteOffset,
      signedPayload.byteOffset + signedPayload.byteLength,
    ) as ArrayBuffer,
  );
  if (!valid) {
    if ((await env.LIMITER.getByName(`pk:${ip}`).note()) !== 'ok') return json({ error: 'too many attempts' }, 429);
    return json({ error: 'invalid signature' }, 401);
  }

  if (signCount > stored.signCount) await dir(env).updatePasskeySignCount(stored.credentialId, signCount);
  const session = await mintSession(env.AGENTS_KEY, stored.userId);
  return json({ ok: true, userId: stored.userId, session }, 200, {
    'Set-Cookie': sessionCookie(session, url.protocol === 'https:'),
  });
}

export async function passkeyList(env: Env, userId: string): Promise<Response> {
  const passkeys = await dir(env).listPasskeys(userId);
  return json({ passkeys });
}

export async function passkeyDelete(env: Env, userId: string, credentialId: string): Promise<Response> {
  const deleted = await dir(env).deletePasskey(credentialId, userId);
  return deleted ? json({ ok: true }) : json({ error: 'not found' }, 404);
}

/** Single route dispatcher so index.ts stays concise. Returns null if path is not a passkey route. */
export async function handlePasskeyRoute(
  request: Request,
  env: Env,
  url: URL,
  getUser: () => Promise<string | null>,
): Promise<Response | null> {
  if (url.pathname === '/api/passkey/login/options' && request.method === 'POST') return passkeyLoginOptions(env, url);
  if (url.pathname === '/api/passkey/login/verify' && request.method === 'POST')
    return passkeyLoginVerify(request, env, url);
  if (!url.pathname.startsWith('/api/passkey')) return null;

  const user = await getUser();
  if (!user) return new Response('unauthorized', { status: 401 });
  if (url.pathname === '/api/passkey/register/options' && request.method === 'POST') {
    return passkeyRegisterOptions(env, url, user);
  }
  if (url.pathname === '/api/passkey/register/verify' && request.method === 'POST') {
    return passkeyRegisterVerify(request, env, url, user);
  }
  if (url.pathname === '/api/passkeys' && request.method === 'GET') return passkeyList(env, user);
  const del = url.pathname.match(/^\/api\/passkeys\/([^/]+)$/);
  if (del && request.method === 'DELETE') return passkeyDelete(env, user, decodeURIComponent(del[1]!));
  return new Response('not found', { status: 404 });
}
