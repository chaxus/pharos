/**
 * agents Worker entry — auth and routing; the real work lives in the Hub (DO).
 *
 * Routes:
 *   GET  /                     public landing page (or a redirect to /app when signed in)
 *   GET  /app                  the console itself (app.html)
 *   GET  /link?code=           device pairing approval screen (same app.html, see web/app.ts)
 *   GET  /robots.txt           generated; see "Indexing" below
 *   GET  /sitemap.xml          generated, public deployments only
 *   GET  /api/config           unauthenticated: { githubAuthUrl, googleAuthUrl } — each null
 *                              unless configured (AUTH_PUBLIC_KEY + AUTH_SERVICE_URL for
 *                              GitHub, plus GOOGLE_LOGIN_ENABLED for Google), so the login
 *                              page knows which buttons to offer
 *   POST /api/login            {key} → HttpOnly cookie (used afterwards by WS and preview)
 *   GET  /api/me               204 when signed in, else 401
 *   GET  /ws?role=web          browser socket (cookie auth)
 *   POST /api/device/code      start pairing (no credential — the device has none yet)
 *   POST /api/device/token     redeem an approved pairing for a device token
 *   GET  /api/pairing?code=    what the approval screen shows
 *   POST /api/pairing/decide   approve or deny a pending code
 *   GET  /api/devices          this account's devices
 *   DEL  /api/devices/:id      revoke one
 *   DEL  /api/account          delete this account for good — Directory row, devices, and
 *                              the account's own Hub storage. Not available to owner.
 *   GET  /ws?role=cli          device socket. x-agents-token (paired device) or
 *                              x-agents-key (shared key). Headers, not the query
 *                              string, which lands in request logs.
 *   GET  /vnext/ws?role=…      Phase-0+ control plane (x-agents-key or client cookie).
 *                              role=device|client. Optional room=/token=. Hibernation DO
 *                              role-directed fan-out (device→clients, client→devices).
 *   ANY  /p/:device/:port/*    dev-server preview tunnel (cookie auth)
 *   everything else            static assets; unmatched paths with a /p/ Referer fall
 *                              back to the tunnel, which is how absolute-path
 *                              assets inside a previewed page get through.
 *
 * Auth defaults to one shared secret, AGENTS_KEY. Optionally, GitHub sign-in through a
 * shared identity service (see auth.ts) — off unless AUTH_PUBLIC_KEY is set.
 *
 * Indexing is opt-in and off by default. Every fork of this repo can deploy the
 * same landing page, and identical copy on many hosts helps nobody, so a
 * deployment is only crawlable once it sets the PUBLIC_SITE_URL var (see
 * wrangler.jsonc): that switches robots.txt from "Disallow: /" to an allow-all,
 * publishes a sitemap, and swaps the landing page's `noindex` meta tag for a
 * canonical link. The console at /app is noindex on every deployment, always.
 */
import { bytesToBase64, base64ToBytes } from 'ranuts/utils';
import { Hub } from './hub.ts';
import type { Env } from './env.ts';
import { Limiter } from './limiter.ts';
import { Directory } from './directory.ts';
import { VNextEcho } from './vnext/echo.ts';
import { vnextWs } from './vnext/routes.ts';
import { notifySignIn, notifyBlocked } from './notify.ts';
import {
  deviceCode,
  deviceToken,
  pairingLookup,
  pairingDecide,
  devicesList,
  deviceRevoke,
  deleteAccount,
} from './api.ts';
import { identifyDevice, upsertUser } from './accounts.ts';
import {
  OWNER,
  safeEqual,
  currentUser,
  mintSession,
  sessionCookie,
  hasLegacyCookie,
  clearLegacyCookie,
} from './auth.ts';
export { Hub, Limiter, Directory, VNextEcho };

const PREVIEW_RE = /^\/p\/([^/]+)\/(\d{2,5})(\/.*)?$/;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!env.AGENTS_KEY) return new Response('AGENTS_KEY is not configured', { status: 500 });
    const url = new URL(request.url);

    if (url.pathname === '/api/login' && request.method === 'POST') return login(request, env, ctx);
    if (url.pathname === '/api/config') {
      // Unauthenticated on purpose — the login page needs this before anyone has signed in,
      // and none of these values are sensitive: a service origin and whether it's wired up
      // are not secrets. A button that leads nowhere useful is worse than not showing one, so
      // each provider's URL is null unless everything it needs is actually configured.
      const identityConfigured = env.AUTH_PUBLIC_KEY && env.AUTH_SERVICE_URL;
      const github = identityConfigured ? env.AUTH_SERVICE_URL : null;
      const google = identityConfigured && env.GOOGLE_LOGIN_ENABLED ? env.AUTH_SERVICE_URL : null;
      return new Response(JSON.stringify({ githubAuthUrl: github, googleAuthUrl: google }), {
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.pathname === '/api/me') {
      const userId = await currentUser(request, env);
      if (!userId) return deny();
      // Owner has no registration concept — it's the one identity that exists without
      // accounts at all. A gh:<id> identity registers itself here, on its first authenticated
      // call after signing in: this is the earliest point the Worker can react to "this is a
      // GitHub account we've never seen", and it's cheap — every later call for the same
      // account is a no-op update, not a fresh registration.
      if (userId !== OWNER) {
        // Handle is a placeholder (userId itself) until the shared session carries a real
        // GitHub login name — see notes/implemented/feature/2026-08-09-github-login-cli-pairing.md. The cap
        // only cares about distinct accounts, not display names, so this doesn't block it.
        const user = await upsertUser(env, userId, userId);
        if (!user) return new Response('this deployment is not accepting new accounts', { status: 403 });
      }
      return new Response(null, { status: 204 });
    }

    // Pairing. The first two carry no credential by necessity — the device has none yet.
    if (url.pathname === '/api/device/code' && request.method === 'POST') return deviceCode(request, env, url.origin);
    if (url.pathname === '/api/device/token' && request.method === 'POST') return deviceToken(request, env);

    // Everything below needs a session.
    if (url.pathname.startsWith('/api/pairing') || url.pathname.startsWith('/api/devices')) {
      const user = await currentUser(request, env);
      if (!user) return deny();
      if (url.pathname === '/api/pairing' && request.method === 'GET') return pairingLookup(request, env, url);
      if (url.pathname === '/api/pairing/decide' && request.method === 'POST') {
        return pairingDecide(request, env, user);
      }
      if (url.pathname === '/api/devices' && request.method === 'GET') return devicesList(env, user);
      const revoke = url.pathname.match(/^\/api\/devices\/([^/]+)$/);
      if (revoke && request.method === 'DELETE') return deviceRevoke(env, user, revoke[1]!);
      return new Response('not found', { status: 404 });
    }

    if (url.pathname === '/api/account' && request.method === 'DELETE') {
      const user = await currentUser(request, env);
      if (!user) return deny();
      // Owner isn't a Directory account — it's the identity AGENTS_KEY proves, with no row
      // to delete and a Hub named 'hub' that every other owner-mode feature depends on.
      // "Delete the owner account" from a web button would either no-op confusingly or wipe
      // the one Hub a key-only deployment actually uses; neither is what a fork's only user
      // meant by clicking it. Real accounts don't have this ambiguity, so they're the only
      // ones this route serves.
      if (user === OWNER) return new Response('owner is not a deletable account', { status: 400 });
      return deleteAccount(env, user);
    }

    // Web Push: subscribe / vapid / answer-from-notification — Hub owns the rows.
    if (url.pathname.startsWith('/api/push')) {
      const user = await currentUser(request, env);
      if (!user) return deny();
      return hub(env, user).fetch(request);
    }

    if (url.pathname === '/ws') return ws(request, env, url);
    if (url.pathname === '/vnext/ws') return vnextWs(request, env, url);

    if (url.pathname === '/robots.txt') return robots(env);
    if (url.pathname === '/sitemap.xml') return sitemap(env);
    if (url.pathname === '/meta.json') return metaJson(env);
    // The console. Its assets are hashed and served from the root, so only the
    // document itself needs the rewrite.
    if (url.pathname === '/app' || url.pathname === '/app/') return page(request, env, url, '/app');
    // The device pairing approval screen — same document as the console (see web/app.ts,
    // which switches on location.pathname), so it gets the console's auth gate and consent
    // gate for free instead of a second, thinner copy of both.
    if (url.pathname === '/link') return page(request, env, url, '/app');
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

const DEFAULT_GA_MEASUREMENT_ID = 'G-XXXXXXXXXX';

/** GA4 measurement ID: explicit env var wins; defaults to the official site ID only on agents.example.com. */
function gaMeasurementId(env: Env, url: URL): string | null {
  const raw = env.GA_MEASUREMENT_ID?.trim();
  if (raw) return raw.toLowerCase() === 'off' ? null : raw;
  return url.hostname === 'agents.example.com' ? DEFAULT_GA_MEASUREMENT_ID : null;
}

function gaHeadHtml(id: string): string {
  const safeId = encodeURIComponent(id);
  return (
    `<script async src="https://www.googletagmanager.com/gtag/js?id=${safeId}"></script>` +
    `<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}` +
    `gtag('js',new Date());gtag('config',${JSON.stringify(id)});</script>`
  );
}

/**
 * Serve one of the built HTML documents.
 *
 * Ask for the extensionless path (`/app`), never the file (`/app.html`): with
 * `html_handling: auto-trailing-slash` the assets server answers `/app` with
 * app.html directly, but answers `/app.html` with a *redirect* to `/app` — and
 * since the Worker runs first, that redirect comes straight back here and loops.
 */
async function page(request: Request, env: Env, url: URL, path: string): Promise<Response> {
  const res = await env.ASSETS.fetch(new Request(new URL(path, url).toString(), request));
  const gaId = gaMeasurementId(env, url);
  if (!gaId) return res;
  return new HTMLRewriter()
    .on('head', {
      element: (el) => {
        el.append(gaHeadHtml(gaId), { html: true });
      },
    })
    .transform(res);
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
  const transformed = new HTMLRewriter()
    .on('meta[name="robots"]', {
      element: (el) => {
        el.remove();
      },
    })
    .on('head', {
      element: (el) => {
        el.append(`<link rel="canonical" href="${site}/">`, { html: true });
        el.append(`<meta property="og:url" content="${site}/">`, { html: true });
        el.append(`<link rel="alternate" type="text/plain" title="llms.txt" href="${site}/llms.txt">`, {
          html: true,
        });
        el.append(
          `<link rel="alternate" type="application/json" title="agents metadata" href="${site}/meta.json">`,
          { html: true },
        );
      },
    })
    .transform(res);
  const headers = new Headers(transformed.headers);
  headers.set(
    'link',
    '</llms.txt>; rel="alternate"; type="text/plain", </meta.json>; rel="alternate"; type="application/json"',
  );
  return new Response(transformed.body, {
    status: transformed.status,
    statusText: transformed.statusText,
    headers,
  });
}

function robots(env: Env): Response {
  const site = siteUrl(env);
  const allowBlock = [
    'Allow: /',
    'Disallow: /app',
    'Disallow: /api/',
    'Disallow: /p/',
    'Disallow: /ws',
  ];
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

/** Machine-readable manifest for agents and directories; public deployments only. */
function metaJson(env: Env): Response {
  const site = siteUrl(env);
  if (!site) return new Response('not found', { status: 404 });
  const payload = {
    schema: `${site}/meta.json`,
    name: 'agents',
    tagline: 'Run coding agents on your own machines, from your phone',
    description:
      'Self-hosted open-source console for coding agents running on your own computers: watch sessions, approve tool calls, dispatch tasks, and proxy local dev servers with no VPN or public IP.',
    url: `${site}/`,
    repository: 'https://github.com/chaxus/agents',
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
    const token = request.headers.get('x-agents-token');
    headers.delete('x-agents-token'); // consumed here; never forwarded to the DO
    headers.delete('x-agents-key');
    headers.set('x-agents-role', 'cli');

    if (token) {
      // A paired device. **deviceId comes from the record the token unlocks**, never from
      // the client — which is what closes the impersonation hole the shared key leaves open
      // (multi-tenant plan §4). Revoked tokens resolve to null, so revocation bites here.
      const device = await identifyDevice(env, token);
      if (!device) return deny();
      headers.set('x-agents-device', device.deviceId);
      headers.set('x-agents-name', url.searchParams.get('name') || device.name);
      userId = device.userId;
    } else {
      // Shared-key device, as before. The id is self-reported and stays that way: there is
      // no record to derive it from. Safe only because with one shared key there is exactly
      // one tenant, so the only machine it could impersonate is your own.
      if (!safeEqual(request.headers.get('x-agents-key') ?? '', env.AGENTS_KEY)) return deny();
      headers.set('x-agents-device', url.searchParams.get('device') ?? 'unknown');
      headers.set('x-agents-name', url.searchParams.get('name') ?? '');
      userId = OWNER;
    }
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
    bodyB64 = bytesToBase64(new Uint8Array(await request.arrayBuffer()));
  }
  let res: { status: number; headers: Record<string, string>; bodyB64: string };
  try {
    res = await hub(env, userId).tunnel(deviceId, port, request.method, path, headers, bodyB64);
  } catch {
    return new Response('preview tunnel timed out (is the device online? right port?)', { status: 504 });
  }
  meterPreview(request, path, res);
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
  return new Response(base64ToBytes(res.bodyB64), { status: res.status, headers: out });
}

/**
 * One structured line per previewed asset, so "is preview actually the cost centre?" stops
 * being a guess.
 *
 * Preview is the only path that bills per *asset* rather than per action: one page load is
 * hundreds of Worker + Durable Object requests, which is why every proposal to make it
 * cheaper — WebRTC included — keeps coming back. Those proposals cost a lot to build and
 * would save an amount nobody has measured. This is the measurement.
 *
 * `console.log` and nothing else: counters would need storage, and spending row writes — the
 * scarcest quota here — to find out whether requests are expensive would be its own joke.
 * Observability is already on (wrangler.jsonc), so these land in the dashboard for free and
 * this whole function can be deleted once the question is answered.
 *
 * `conditional` is the one that matters: a high share of conditional requests answered 304
 * means the browser is already caching and there is nothing to win. A low share means a
 * plain Service Worker cache would help — no p2p required. See the multi-tenant plan,
 * 附录 A「追问」⑤.
 */
function meterPreview(request: Request, path: string, res: { status: number; bodyB64: string }): void {
  console.log(
    JSON.stringify({
      m: 'preview',
      path: path.split('?')[0]?.slice(0, 120),
      status: res.status,
      // Bytes actually delivered, not the base64 that carried them.
      bytes: Math.floor((res.bodyB64.length * 3) / 4),
      conditional: request.headers.has('if-none-match') || request.headers.has('if-modified-since'),
    }),
  );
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
