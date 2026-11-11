/**
 * Web Push crypto: length gates, endpoint allowlist, VAPID header shape.
 * Full RFC 8291 byte vectors need a decrypt harness; encrypt + JWT structure
 * is enough to catch a broken import or a wrong host filter.
 */
import { describe, expect, it } from 'vitest';
import { encryptPayload, fromB64u, isPushEndpoint, MAX_PLAINTEXT, toB64u, vapidAuthorization } from '../src/webpush.ts';

describe('webpush helpers', () => {
  it('round-trips base64url', () => {
    const bytes = new Uint8Array([1, 2, 255, 0, 128]);
    expect(fromB64u(toB64u(bytes))).toEqual(bytes);
  });

  it('allows known push hosts and refuses SSRF targets', () => {
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isPushEndpoint('https://updates.push.services.mozilla.com/w/push')).toBe(true);
    expect(isPushEndpoint('https://wns2-db5p.notify.windows.com/w/?token=x')).toBe(true);
    expect(isPushEndpoint('https://evil.example/hook')).toBe(false);
    expect(isPushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
  });

  it('refuses plaintext over the aes128gcm record budget', async () => {
    const sub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/x',
      keys: {
        // 65-byte uncompressed point + 16-byte auth, arbitrary but well-formed lengths
        p256dh: toB64u(new Uint8Array(65).fill(4)),
        auth: toB64u(new Uint8Array(16).fill(9)),
      },
    };
    // Fix the first byte so importKey accepts an uncompressed point.
    const pub = fromB64u(sub.keys.p256dh);
    pub[0] = 4;
    sub.keys.p256dh = toB64u(pub);

    await expect(encryptPayload(new Uint8Array(MAX_PLAINTEXT + 1), sub)).rejects.toThrow(/max/);
  });

  it('builds a vapid t=, k= authorization header', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const pub = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const auth = await vapidAuthorization('https://fcm.googleapis.com/fcm/send/tok', {
      publicKey: toB64u(pub),
      privateKey: jwk.d!,
      subject: 'mailto:push@example.com',
    });
    expect(auth.startsWith('vapid t=')).toBe(true);
    expect(auth).toContain(', k=');
    const jwt = auth.slice('vapid t='.length, auth.indexOf(', k='));
    const [, payload] = jwt.split('.');
    const claims = JSON.parse(new TextDecoder().decode(fromB64u(payload!))) as {
      aud: string;
      sub: string;
    };
    expect(claims.aud).toBe('https://fcm.googleapis.com');
    expect(claims.sub).toBe('mailto:push@example.com');
  });
});
