import type { Env } from './env.ts';

export function siteUrl(env: Env): string | null {
  const raw = env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '');
  return raw ? raw : null;
}

export function robots(env: Env): Response {
  const site = siteUrl(env);
  const allowBlock = ['Allow: /', 'Disallow: /app', 'Disallow: /api/', 'Disallow: /p/', 'Disallow: /ws'];
  const body = site
    ? // Search and AI crawlers alike: being quotable by an assistant is worth
      // more to a developer tool than staying out of training data. Only the
      // authenticated surfaces are closed off.
      [
        'User-agent: *',
        ...allowBlock,
        '',
        'User-agent: OAI-SearchBot',
        ...allowBlock,
        '',
        'User-agent: GPTBot',
        ...allowBlock,
        '',
        'User-agent: ClaudeBot',
        ...allowBlock,
        '',
        'User-agent: PerplexityBot',
        ...allowBlock,
        '',
        'User-agent: Google-Extended',
        ...allowBlock,
        '',
        `Sitemap: ${site}/sitemap.xml`,
        '',
      ].join('\n')
    : // Not configured as a public site: this is someone's private console.
      [
        '# Private deployment. Set PUBLIC_SITE_URL to publish the landing page.',
        'User-agent: *',
        'Disallow: /',
        '',
      ].join('\n');
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

/** One indexable URL: the landing page. The console is noindex everywhere. */
export function sitemap(env: Env): Response {
  const site = siteUrl(env);
  if (!site) return new Response('not found', { status: 404 });
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `  <url><loc>${site}/</loc></url>\n` +
    '</urlset>\n';
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}

/** Machine-readable manifest for agents and directories; public deployments only. */
export function metaJson(env: Env): Response {
  const site = siteUrl(env);
  if (!site) return new Response('not found', { status: 404 });
  const payload = {
    schema: `${site}/meta.json`,
    name: 'Pharos',
    tagline: 'Run coding agents on your own machines, from your phone',
    description:
      'Self-hosted open-source console for coding agents running on your own computers: watch sessions, approve tool calls, dispatch tasks, and proxy local dev servers with no VPN or public IP.',
    url: `${site}/`,
    repository: 'https://github.com/chaxus/pharos',
    license: 'MIT',
    author: {
      name: 'chaxus',
      url: 'https://chaxus.com/',
      github: 'https://github.com/chaxus',
    },
    links: {
      llms: `${site}/llms.txt`,
      sitemap: `${site}/sitemap.xml`,
      manifest: `${site}/manifest.webmanifest`,
    },
  };
  return new Response(`${JSON.stringify(payload, null, 2)}\n`, {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=3600',
      'access-control-allow-origin': '*',
    },
  });
}
