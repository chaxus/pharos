import { env, SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

const KEY = env.AGENTS_KEY;

describe('one-time magic login (`agents open`)', () => {
  it('mints a 60s code via x-agents-key, redeems once for cookie + session, and rejects replay', async () => {
    const mintRes = await SELF.fetch('http://localhost/api/login/magic', {
      method: 'POST',
      headers: { 'x-agents-key': KEY },
    });
    expect(mintRes.status).toBe(200);
    expect(mintRes.headers.get('cache-control')).toBe('no-store');
    const minted = (await mintRes.json()) as { code: string; url: string; expiresIn: number };
    expect(minted.code.startsWith('phm_')).toBe(true);
    expect(minted.url).toBe(`http://localhost/?magic=${encodeURIComponent(minted.code)}`);
    expect(minted.expiresIn).toBe(60);

    // First redeem succeeds and sets HttpOnly session cookie + returns Bearer session.
    const redeem1 = await SELF.fetch('http://localhost/api/login/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: minted.code, token: true }),
    });
    expect(redeem1.status).toBe(200);
    expect(redeem1.headers.get('set-cookie')).toContain('agents_session=v1.');
    const body = (await redeem1.json()) as { session: string; userId: string; isOwner: boolean };
    expect(body.session.startsWith('v1.')).toBe(true);
    expect(body.userId).toBe('owner');
    expect(body.isOwner).toBe(true);

    // Replay of the exact same code is rejected.
    const redeem2 = await SELF.fetch('http://localhost/api/login/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: minted.code, token: true }),
    });
    expect(redeem2.status).toBe(401);
  });

  it('refuses unauthenticated mint and invalid redeem codes', async () => {
    const unauth = await SELF.fetch('http://localhost/api/login/magic', { method: 'POST' });
    expect(unauth.status).toBe(401);

    const bad = await SELF.fetch('http://localhost/api/login/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'phm_bogus' }),
    });
    expect(bad.status).toBe(401);
  });
});
