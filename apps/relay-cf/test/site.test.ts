/**
 * Public surface: the landing page, the console's new address, and the two
 * generated files that decide whether a deployment is crawlable.
 *
 * Why this is worth testing: indexing is opt-in per deployment (PUBLIC_SITE_URL),
 * and every failure mode here is silent. A robots.txt that says "Allow" on a
 * private console, or a landing page that keeps its `noindex` on the site that
 * is supposed to rank, both look completely fine in a browser.
 */
import { SELF, env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';
import worker from '../src/index.ts';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';
const SITE = 'https://agents.example.com';

/** Run the worker with PUBLIC_SITE_URL set, i.e. as a published deployment. */
function asPublicSite(path: string, init?: RequestInit): Promise<Response> {
  return worker.fetch(new Request(`${ORIGIN}${path}`, init), { ...env, PUBLIC_SITE_URL: SITE });
}

async function loginCookie(): Promise<string> {
  const r = await SELF.fetch(`${ORIGIN}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: KEY }),
  });
  expect(r.status).toBe(204);
  return r.headers.get('set-cookie')!.split(';')[0]!;
}

describe('robots.txt', () => {
  it('keeps a private deployment out of search entirely', async () => {
    const r = await SELF.fetch(`${ORIGIN}/robots.txt`);
    const body = await r.text();
    expect(r.status).toBe(200);
    expect(body).toContain('Disallow: /');
    expect(body).not.toContain('Allow: /');
    expect(body).not.toContain('Sitemap:');
  });

  it('opens up and advertises the sitemap once PUBLIC_SITE_URL is set', async () => {
    const body = await (await asPublicSite('/robots.txt')).text();
    expect(body).toContain('Allow: /');
    expect(body).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    // The authenticated surfaces stay closed even on a public site.
    expect(body).toContain('Disallow: /app');
    expect(body).toContain('Disallow: /api/');
    expect(body).toContain('Disallow: /p/');
  });
});

describe('sitemap.xml', () => {
  it('does not exist on a private deployment', async () => {
    expect((await SELF.fetch(`${ORIGIN}/sitemap.xml`)).status).toBe(404);
  });

  it('lists the landing page — and only that — on a public one', async () => {
    const r = await asPublicSite('/sitemap.xml');
    const body = await r.text();
    expect(r.status).toBe(200);
    expect(body).toContain(`<loc>${SITE}/</loc>`);
    expect(body.match(/<loc>/g)).toHaveLength(1);
    expect(body).not.toContain('/app');
  });

  it('tolerates a trailing slash in PUBLIC_SITE_URL', async () => {
    const r = await worker.fetch(new Request(`${ORIGIN}/sitemap.xml`), { ...env, PUBLIC_SITE_URL: `${SITE}/` });
    expect(await r.text()).toContain(`<loc>${SITE}/</loc>`);
  });
});

describe('landing page and console', () => {
  it('serves the landing page to a visitor', async () => {
    const r = await SELF.fetch(`${ORIGIN}/`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    const html = await r.text();
    expect(html).toContain('<h1>');
    // Built as noindex: an unconfigured fork must not compete with upstream.
    expect(html).toContain('name="robots"');
  });

  it('drops the noindex and adds a canonical when the site is public', async () => {
    const html = await (await asPublicSite('/')).text();
    expect(html).toContain(`<link rel="canonical" href="${SITE}/">`);
    expect(html).toContain(`<meta property="og:url" content="${SITE}/">`);
    expect(html).not.toContain('name="robots"');
  });

  it('sends the signed-in owner straight to the console (old bookmarks keep working)', async () => {
    const cookie = await loginCookie();
    const r = await SELF.fetch(`${ORIGIN}/`, { headers: { cookie }, redirect: 'manual' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(`${ORIGIN}/app`);
  });

  it('serves the console at /app, with and without the trailing slash', async () => {
    for (const path of ['/app', '/app/']) {
      const r = await SELF.fetch(`${ORIGIN}${path}`);
      expect(r.status).toBe(200);
      const html = await r.text();
      expect(html).toContain('id="app"');
      // The console is never indexable, on any deployment.
      expect(html).toContain('noindex');
    }
  });

  it('does not require a key to read the landing page (crawlers have no cookie)', async () => {
    const r = await SELF.fetch(`${ORIGIN}/`);
    expect(r.status).not.toBe(401);
  });
});
