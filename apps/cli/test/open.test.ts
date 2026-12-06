import { describe, it, expect } from 'vitest';
import { renderTerminalQr, requestMagicLogin } from '../src/open.ts';

describe('agents open (magic login)', () => {
  it('requests a one-time magic URL using x-agents-key or x-agents-token', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(input);
      seenHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(
        JSON.stringify({ code: 'phm_test123', url: 'https://pharos.example.com/?magic=phm_test123', expiresIn: 60 }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const res = await requestMagicLogin('https://pharos.example.com/', { key: 'secret-k' }, fakeFetch);
    expect(seenUrl).toBe('https://pharos.example.com/api/login/magic');
    expect(seenHeaders['x-agents-key']).toBe('secret-k');
    expect(res.code).toBe('phm_test123');
    expect(res.expiresIn).toBe(60);

    const qr = renderTerminalQr(res.url);
    expect(qr.split('\n').length).toBeGreaterThan(8);
  });

  it('prefers x-agents-token when deviceToken is present', async () => {
    let seenHeaders: Record<string, string> = {};
    const fakeFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      seenHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(
        JSON.stringify({ code: 'phm_dev', url: 'https://pharos.example.com/?magic=phm_dev', expiresIn: 60 }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    await requestMagicLogin('https://pharos.example.com', { key: 'k', deviceToken: 'agt_tok' }, fakeFetch);
    expect(seenHeaders['x-agents-token']).toBe('agt_tok');
    expect(seenHeaders['x-agents-key']).toBeUndefined();
  });
});
