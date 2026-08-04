/**
 * agents Worker entry — auth and routing; the real work lives in the Hub (DO).
 *
 * Routes:
 *   GET  /                     public landing page (or a redirect to /app when signed in)
 *   GET  /app                  the console itself (app.html)
 *   GET  /robots.txt           generated; see "Indexing" below
 *   GET  /sitemap.xml          generated, public deployments only
 *   POST /api/login            {key} → HttpOnly cookie (used afterwards by WS and preview)
 *   GET  /api/me               204 when signed in, else 401
 *   GET  /ws?role=web          browser socket (cookie auth)
 *   GET  /ws?role=cli          device socket (key in the x-agents-key header —
 *                              not the query string, which lands in request logs)
 *   ANY  /p/:device/:port/*    dev-server preview tunnel (cookie auth)
 *   everything else            static assets; unmatched paths with a /p/ Referer fall
 *                              back to the tunnel, which is how absolute-path
 *                              assets inside a previewed page get through.
 *
 * Auth is one shared secret, AGENTS_KEY (single-user product, deliberately no OIDC).
 *
 * Indexing is opt-in and off by default. Every fork of this repo can deploy the
 * same landing page, and identical copy on many hosts helps nobody, so a
 * deployment is only crawlable once it sets the PUBLIC_SITE_URL var (see
 * wrangler.jsonc): that switches robots.txt from "Disallow: /" to an allow-all,
 * publishes a sitemap, and swaps the landing page's `noindex` meta tag for a
 * canonical link. The console at /app is noindex on every deployment, always.
 */
import { Hub, type Env } from './hub.ts';
import { Limiter } from './limiter.ts';
import { notifySignIn, notifyBlocked } from './notify.ts';
import {
  OWNER,
  safeEqual,
  currentUser,
  mintSession,
  sessionCookie,
  hasLegacyCookie,
  clearLegacyCookie,
} from './auth.ts';
export { Hub, Limiter };

const PREVIEW_RE = /^\/p\/([^/]+)\/(\d{2,5})(\/.*)?$/;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!env.AGENTS_KEY) return new Response('AGENTS_KEY is not configured', { status: 500 });
    const url = new URL(request.url);

    if (url.pathname === '/api/login' && request.method === 'POST') return login(request, env, ctx);
    if (url.pathname === '/api/me') {
      return (await currentUser(request, env)) ? new Response(null, { status: 204 }) : deny();
    }

    if (url.pathname === '/ws') return ws(request, env, url);

    if (url.pathname === '/robots.txt') return robots(env);
    if (url.pathname === '/sitemap.xml') return sitemap(env);
    // The console. Its assets are hashed and served from the root, so only the
    // document itself needs the rewrite.
    if (url.pathname === '/app' || url.pathname === '/app/') return page(request, env, url, '/app');
    // The landing page — except for the owner, whose bookmark and installed PWA
    // both point at `/` and should still land in the console.
    if (url.pathname === '/') {
      if (await currentUser(request, env)) return Response.redirect(new URL('/app', url).toString(), 302);
      return landing(request, env, url);
    }

    const preview = url.pathname.match(PREVIEW_RE);
    if (preview) {
      const user = await currentUser(request, env);
      if (!user) return deny();
      return tunnel(request, env, user, preview[1]!, Number(preview[2]!), (preview[3] ?? '/') + url.search);
    }

    // Absolute-path requests from a previewed page (/assets/x.js, /@vite/client…)
    const ref = request.headers.get('Referer');
    if (ref) {
      const refMatch = new URL(ref).pathname.match(PREVIEW_RE);
      if (refMatch) {
        const user = await currentUser(request, env);
        if (user) return tunnel(request, env, user, refMatch[1]!, Number(refMatch[2]!), url.pathname + url.search);
      }
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

/** The public URL of this deployment, without a trailing slash — unset = private. */
function siteUrl(env: Env): string | null {
  const raw = env.PUBLIC_SITE_URL?.trim();
  return raw ? raw.replace(/\/+$/, '') : null;
}

/**
 * Serve one of the built HTML documents.
 *
 * Ask for the extensionless path (`/app`), never the file (`/app.html`): with
 * `html_handling: auto-trailing-slash` the assets server answers `/app` with
 * app.html directly, but answers `/app.html` with a *redirect* to `/app` — and
 * since the Worker runs first, that redirect comes straight back here and loops.
 */
function page(request: Request, env: Env, url: URL, path: string): Promise<Response> {
  return env.ASSETS.fetch(new Request(new URL(path, url).toString(), request));
}

/**
 * The landing page. Private deployments get it exactly as built (it carries a
 * `noindex` meta tag); public ones get that tag swapped for a canonical link,
 * so every fork points search engines at the one site that should rank.
 */
async function landing(request: Request, env: Env, url: URL): Promise<Response> {
  const res = await page(request, env, url, '/');
  const site = siteUrl(env);
  if (!site) return res;
  return new HTMLRewriter()
    .on('meta[name="robots"]', {
      element: (el) => {
        el.remove();
      },
    })
    .on('head', {
      element: (el) => {
        el.append(`<link rel="canonical" href="${site}/">`, { html: true });
        el.append(`<meta property="og:url" content="${site}/">`, { html: true });
      },
    })
    .transform(res);
}

function robots(env: Env): Response {
  const site = siteUrl(env);
  const body = site
    ? // Search and AI crawlers alike: being quotable by an assistant is worth
      // more to a developer tool than staying out of training data. Only the
      // authenticated surfaces are closed off.
      [
        'User-agent: *',
        'Allow: /',
        'Disallow: /app',
        'Disallow: /api/',
        'Disallow: /p/',
        'Disallow: /ws',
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
function sitemap(env: Env): Response {
  const site = siteUrl(env);
  if (!site) return new Response('not found', { status: 404 });
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `  <url><loc>${site}/</loc></url>\n` +
    '</urlset>\n';
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}

async function login(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { key?: string } | null;
  // A correct key always gets in. Rate limiting must not lock the owner out:
  // the first version checked the limit first and locked me out for ten minutes.
  if (!body?.key || !safeEqual(body.key, env.AGENTS_KEY)) {
    // One round trip, not two: this path is unauthenticated, so it is the one a flood
    // would target, and it should not cost more than it has to. Past the threshold,
    // answer 429 so automated guessing backs off.
    const outcome = await limiter(env, request).note();
    // Only the moment the limit is crossed is worth a message. Alerting on every attempt
    // past it would turn an unauthenticated endpoint into a chat-flooding amplifier.
    if (outcome === 'justBlocked') ctx.waitUntil(notifyBlocked(env, request));
    if (outcome !== 'ok') return new Response('too many attempts', { status: 429, headers: { 'retry-after': '600' } });
    return deny();
  }
  // waitUntil, not await: the webhook is a side channel and must not sit between the
  // user and their session, nor fail the sign-in when Lark is having a bad day.
  ctx.waitUntil(notifySignIn(env, request));
  const secure = new URL(request.url).protocol === 'https:';
  // The browser gets a signed session, never the key itself — see auth.ts.
  const headers = new Headers();
  headers.append('Set-Cookie', sessionCookie(await mintSession(env.AGENTS_KEY, OWNER), secure));
  if (hasLegacyCookie(request)) headers.append('Set-Cookie', clearLegacyCookie(secure));
  return new Response(null, { status: 204, headers });
}

/**
 * Per-IP limiter for the one unauthenticated path.
 *
 * Falls back to a single shared shard when the IP header is missing (local dev, odd proxies):
 * degrading to the old global behaviour is safe, while trusting a spoofable header for
 * sharding would hand every attacker their own fresh budget.
 */
function limiter(env: Env, request: Request): DurableObjectStub<Limiter> {
  const ip = request.headers.get('cf-connecting-ip')?.trim();
  return env.LIMITER.getByName(ip ? `ip:${ip}` : 'ip:unknown');
}

async function ws(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
  const role = url.searchParams.get('role');
  const headers = new Headers(request.headers);
  let userId: string;
  if (role === 'cli') {
    if (!safeEqual(request.headers.get('x-agents-key') ?? '', env.AGENTS_KEY)) return deny();
    headers.delete('x-agents-key'); // consumed here; never forwarded to the DO
    headers.set('x-agents-role', 'cli');
    // Still self-reported, and still only safe because the key *is* the tenant. Once devices
    // carry their own tokens this comes from the token record instead — see the multi-tenant
    // plan §4: within a tenant a device can currently claim to be another one.
    headers.set('x-agents-device', url.searchParams.get('device') ?? 'unknown');
    headers.set('x-agents-name', url.searchParams.get('name') ?? '');
    userId = OWNER;
  } else {
    const user = await currentUser(request, env);
    if (!user) return deny();
    headers.set('x-agents-role', 'web');
    userId = user;
  }
  return hub(env, userId).fetch(new Request(request.url, { headers }));
}

async function tunnel(
  request: Request,
  env: Env,
  userId: string,
  deviceId: string,
  port: number,
  path: string,
): Promise<Response> {
  const headers: Record<string, string> = {};
  for (const [k, v] of request.headers) {
    // Host and Cookie are not forwarded: the target is a local dev server
    if (!/^(host|cookie|cf-|x-forwarded-)/i.test(k)) headers[k] = v;
  }
  let bodyB64: string | undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    bodyB64 = b64(new Uint8Array(await request.arrayBuffer()));
  }
  let res: { status: number; headers: Record<string, string>; bodyB64: string };
  try {
    res = await hub(env, userId).tunnel(deviceId, port, request.method, path, headers, bodyB64);
  } catch {
    return new Response('preview tunnel timed out (is the device online? right port?)', { status: 504 });
  }
  const out = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    // The CLI already decoded the body; length must match what we actually send
    if (/^(content-encoding|content-length|transfer-encoding|connection)$/i.test(k)) continue;
    // Re-prefix relative redirects so they stay inside /p/
    if (k.toLowerCase() === 'location' && v.startsWith('/')) {
      out.set(k, `/p/${deviceId}/${port}${v}`);
      continue;
    }
    out.append(k, v);
  }
  return new Response(unb64(res.bodyB64), { status: res.status, headers: out });
}

/**
 * The Hub for one tenant.
 *
 * ⚠️ OWNER keeps the bare name `'hub'`. A Durable Object's name *is* its identity, so
 * renaming it points at a brand-new, empty instance — every existing deployment's session
 * history would still be on disk with nothing routing to it. Keeping the old name is a
 * zero-migration path; real users get `u:<id>` and start empty anyway.
 */
function hub(env: Env, userId: string): DurableObjectStub<Hub> {
  return env.HUB.getByName(userId === OWNER ? 'hub' : `u:${userId}`);
}

function deny(): Response {
  return new Response('unauthorized', { status: 401 });
}

function b64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
