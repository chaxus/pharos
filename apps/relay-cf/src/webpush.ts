/**
 * Web Push sender for workerd: RFC 8291 aes128gcm + RFC 8292 VAPID.
 * Web Crypto only — no node:crypto, no `web-push` package.
 *
 * Shape adapted from the public Workers write-up at xndr.io (MIT-usable sample);
 * kept local so the Worker stays dependency-light and the ECDH `$public` typing
 * quirk is handled once here.
 */
export type PushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export type VapidKeys = {
  /** base64url, 65-byte uncompressed P-256 point */
  publicKey: string;
  /** base64url, 32-byte private scalar `d` (web-push CLI format) */
  privateKey: string;
  /** mailto: or https: contact for the push service */
  subject: string;
};

export type PushSendOptions = {
  ttl?: number;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
  topic?: string;
};

const enc = new TextEncoder();
/** 4096 − header (86) − delimiter (1) − GCM tag (16). */
export const MAX_PLAINTEXT = 3993;

export function toB64u(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64u(s: string): Uint8Array {
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

export async function signVapidJwt(
  claims: { aud: string; exp: number; sub: string },
  vapid: VapidKeys,
): Promise<string> {
  const pub = fromB64u(vapid.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) {
    throw new Error('VAPID public key must be a 65-byte uncompressed P-256 point');
  }
  const key = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: toB64u(pub.slice(1, 33)),
      y: toB64u(pub.slice(33)),
      d: vapid.privateKey,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const unsigned = `${toB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))}.${toB64u(enc.encode(JSON.stringify(claims)))}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned));
  return `${unsigned}.${toB64u(new Uint8Array(sig))}`;
}

export async function vapidAuthorization(endpoint: string, vapid: VapidKeys, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + 12 * 60 * 60;
  const jwt = await signVapidJwt({ aud: new URL(endpoint).origin, exp, sub: vapid.subject }, vapid);
  return `vapid t=${jwt}, k=${vapid.publicKey}`;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** Encrypt plaintext for one subscription (RFC 8291). */
export async function encryptPayload(
  plaintext: Uint8Array,
  sub: PushSubscription,
  fixed?: { salt: Uint8Array; keys: CryptoKeyPair },
): Promise<Uint8Array> {
  if (plaintext.length > MAX_PLAINTEXT) {
    throw new Error(`payload is ${plaintext.length} bytes, max ${MAX_PLAINTEXT}`);
  }
  const uaPublic = fromB64u(sub.keys.p256dh);
  const authSecret = fromB64u(sub.keys.auth);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const as =
    fixed?.keys ??
    ((await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair);
  const asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', as.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  // Variable form: Workers types name the field `$public`; workerd binds `public`.
  const ecdh = { name: 'ECDH', public: uaKey };
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, as.privateKey, 256));

  const ikm = await hkdf(authSecret, ecdhSecret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce },
    aes,
    concat(plaintext, new Uint8Array([2])),
  );

  const header = new Uint8Array(86);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = 65;
  header.set(asPublic, 21);
  return concat(header, new Uint8Array(ciphertext));
}

/** Known browser push hosts — refuse arbitrary endpoints (SSRF). */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /\.notify\.windows\.com$/,
  /\.push\.apple\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
];

export function isPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

/** POST one encrypted (or empty) push. Caller deletes the sub on 404/410. */
export async function sendWebPush(
  sub: PushSubscription,
  payload: string | null,
  vapid: VapidKeys,
  opts: PushSendOptions = {},
): Promise<Response> {
  if (!isPushEndpoint(sub.endpoint)) {
    return new Response('refused: endpoint host not a known push service', { status: 400 });
  }
  if (opts.topic !== undefined && !/^[A-Za-z0-9_-]{1,32}$/.test(opts.topic)) {
    throw new Error('Topic must be 1 to 32 base64url characters');
  }
  const headers: Record<string, string> = {
    Authorization: await vapidAuthorization(sub.endpoint, vapid),
    TTL: String(opts.ttl ?? 86_400),
  };
  if (opts.urgency) headers.Urgency = opts.urgency;
  if (opts.topic) headers.Topic = opts.topic;
  let body: Uint8Array | null = null;
  if (payload !== null) {
    body = await encryptPayload(enc.encode(payload), sub);
    headers['Content-Encoding'] = 'aes128gcm';
    headers['Content-Type'] = 'application/octet-stream';
  }
  return fetch(sub.endpoint, { method: 'POST', headers, body });
}
