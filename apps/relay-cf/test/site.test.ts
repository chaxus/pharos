/**
 * Public surface: noop-style console-first root (`/`), `/app`, `/app/`, and
 * strict `noindex` / `Disallow: /` privacy across every deployment.
 */
import { SELF, env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../src/index.ts';

const ORIGIN = 'https://agents.test';
const SITE = 'https://agents.example.com';

function asPublicSite(path: string, init?: RequestInit): Promise<Response> {
  return worker.fetch(new Request(`${ORIGIN}${path}`, init), { ...env, PUBLIC_SITE_URL: SITE });
}

describe('robots.txt and sitemap.xml', () => {
  it('keeps every deployment private and non-indexable', async () => {
    for (const r of [await SELF.fetch(`${ORIGIN}/robots.txt`), await asPublicSite('/robots.txt')]) {
      const body = await r.text();
      expect(r.status).toBe(200);
      expect(body).toContain('Disallow: /');
      expect(body).not.toContain('Allow: /');
      expect(body).not.toContain('Sitemap:');
    }
  });

  it('never publishes a sitemap.xml', async () => {
    expect((await SELF.fetch(`${ORIGIN}/sitemap.xml`)).status).toBe(404);
    expect((await asPublicSite('/sitemap.xml')).status).toBe(404);
  });
});

describe('console-first root', () => {
  it('serves the noindex console directly at /, /app, /app/, and /link', async () => {
    for (const path of ['/', '/app', '/app/', '/link']) {
      const r = await SELF.fetch(`${ORIGIN}${path}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('content-type')).toContain('text/html');
      const html = await r.text();
      expect(html).toContain('id="app"');
      expect(html).toContain('noindex');
    }
  });
});
