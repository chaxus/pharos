/**
 * Control-plane E2E helpers (AES-256-GCM via Web Crypto / Node crypto).
 *
 * Pairing token is preferred key material. Connect with room=sha256(token)[:32]
 * so the relay never sees the raw token.
 */

const INFO = new TextEncoder().encode('agents-vnext-e2e-v1');
const AAD = new TextEncoder().encode('vnext.sealed.v1');

function b64encode(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64decode(s: string): Uint8Array {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** SHA-256 hex, first 32 chars — same room id as apps/host-mac pair. */
export function roomIdFromToken(token: string): string {
  const hash = crypto.createHash('sha256').update(token, 'utf8').digest('hex');
  return hash.slice(0, 32);
}

async function deriveAesKey(secret: string): Promise<Awaited<ReturnType<typeof crypto.subtle.deriveKey>>> {
  const ikm = new TextEncoder().encode(secret);
  const baseKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export type SealedEnvelope = {
  v: 1;
  type: 'vnext.sealed';
  payload: { alg: 'AES-256-GCM'; nonce: string; ciphertext: string };
};

export async function sealJson(secret: string, inner: unknown): Promise<SealedEnvelope> {
  const key = await deriveAesKey(secret);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(inner));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD }, key, plain),
  );
  return {
    v: 1,
    type: 'vnext.sealed',
    payload: {
      alg: 'AES-256-GCM',
      nonce: b64encode(nonce),
      ciphertext: b64encode(ct),
    },
  };
}

export async function openSealed(secret: string, sealed: SealedEnvelope): Promise<unknown> {
  const key = await deriveAesKey(secret);
  const nonce = b64decode(sealed.payload.nonce);
  const ct = b64decode(sealed.payload.ciphertext);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: AAD }, key, ct);
  return JSON.parse(new TextDecoder().decode(plain));
}

export function isCleartextType(type: string): boolean {
  return type === 'vnext.hello';
}
