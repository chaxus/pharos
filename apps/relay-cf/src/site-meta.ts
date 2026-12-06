import type { Env } from './env.ts';

export function siteUrl(env: Env): string | null {
  const raw = env.PUBLIC_SITE_URL?.trim().replace(/\/+$/, '');
  return raw ? raw : null;
}

export function robots(_env: Env): Response {
  const body = ['# Private Pharos console deployment.', 'User-agent: *', 'Disallow: /', ''].join('\n');
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

/** Private console deployments do not publish a sitemap. */
export function sitemap(_env: Env): Response {
  return new Response('not found', { status: 404 });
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
