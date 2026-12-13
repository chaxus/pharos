import { describe, it, expect } from 'vitest';
import { env, SELF } from 'cloudflare:test';
import { toB64Url } from '../src/passkeys.ts';

const te = new TextEncoder();

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
}

describe('WebAuthn Passkey registration and passwordless sign-in', () => {
  it('registers a real ES256 passkey, signs in with a verified assertion, rejects replay, and deletes', async () => {
    // 1. Sign in as owner to get a session cookie
    const login = await SELF.fetch('https://example.com/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: env.AGENTS_KEY }),
    });
    expect(login.status).toBe(204);
    const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';

    // 2. Request registration options
    const regOptRes = await SELF.fetch('https://example.com/api/passkey/register/options', {
      method: 'POST',
      headers: { cookie },
    });
    expect(regOptRes.status).toBe(200);
    const regOpt = (await regOptRes.json()) as { challenge: string; rp: { id: string } };
    expect(regOpt.rp.id).toBe('example.com');

    // 3. Generate a real P-256 keypair (simulating Face ID / Touch ID hardware key)
    const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    const spki = new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey));
    const credId = 'cred-macbook-touchid-1';
    const regClientData = toB64Url(
      te.encode(
        JSON.stringify({ type: 'webauthn.create', challenge: regOpt.challenge, origin: 'https://example.com' }),
      ),
    );

    const regVer = await SELF.fetch('https://example.com/api/passkey/register/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        credentialId: credId,
        publicKeySpki: toB64Url(spki),
        clientDataJSON: regClientData,
        label: 'MacBook Touch ID',
      }),
    });
    expect(regVer.status).toBe(201);

    // 4. List passkeys
    const listed = (await (await SELF.fetch('https://example.com/api/passkeys', { headers: { cookie } })).json()) as {
      passkeys: { credentialId: string; label: string }[];
    };
    expect(listed.passkeys.some((p) => p.credentialId === credId && p.label === 'MacBook Touch ID')).toBe(true);

    // 5. Public passwordless login: get challenge & sign authenticatorData || sha256(clientDataJSON)
    const loginOpt = (await (
      await SELF.fetch('https://example.com/api/passkey/login/options', { method: 'POST' })
    ).json()) as { challenge: string; rpId: string };
    const authClientBytes = te.encode(
      JSON.stringify({ type: 'webauthn.get', challenge: loginOpt.challenge, origin: 'https://example.com' }),
    );
    const rpHash = await sha256(te.encode('example.com'));
    const authData = new Uint8Array(37);
    authData.set(rpHash, 0);
    authData[32] = 0x05; // UP + UV
    new DataView(authData.buffer).setUint32(33, 1, false);

    const clientHash = await sha256(authClientBytes);
    const signedData = new Uint8Array(authData.length + clientHash.length);
    signedData.set(authData, 0);
    signedData.set(clientHash, authData.length);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, signedData));

    const verifyBody = JSON.stringify({
      credentialId: credId,
      authenticatorData: toB64Url(authData),
      clientDataJSON: toB64Url(authClientBytes),
      signature: toB64Url(sig),
    });

    const authRes = await SELF.fetch('https://example.com/api/passkey/login/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: verifyBody,
    });
    expect(authRes.status).toBe(200);
    const authJson = (await authRes.json()) as { ok: boolean; userId: string; session: string };
    expect(authJson.ok).toBe(true);
    expect(authJson.userId).toBe('owner');
    expect(authJson.session.startsWith('v1.')).toBe(true);
    expect(authRes.headers.get('set-cookie')).toContain('HttpOnly');

    // 6. Replay of the exact same challenge must fail
    const replay = await SELF.fetch('https://example.com/api/passkey/login/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: verifyBody,
    });
    expect(replay.status).toBe(401);

    // 7. Delete passkey
    const delRes = await SELF.fetch(`https://example.com/api/passkeys/${encodeURIComponent(credId)}`, {
      method: 'DELETE',
      headers: { cookie },
    });
    expect(delRes.status).toBe(200);
  });
});
