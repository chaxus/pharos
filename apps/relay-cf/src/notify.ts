/**
 * Lark / Feishu webhook notifications for sign-in events.
 *
 * Entirely optional: with `LARK_WEBHOOK_URL` unset — the default, and what every fork
 * gets — nothing here runs and nothing is sent. Both values are secrets and live in
 * `wrangler secret put` (or `.dev.vars` locally), never in the repository.
 *
 * **What is notified, and what deliberately is not.** A successful sign-in is worth
 * knowing about: with a single shared key, "someone signed in" is the only evidence you
 * will ever get that the key is in use somewhere. A *failed* attempt is not notified —
 * that path is unauthenticated, so anyone could use it to spam your chat and to burn a
 * subrequest per attempt. The rate-limit threshold being crossed is notified instead:
 * same signal, at most once per window.
 */

/** Signed per Lark's custom-bot scheme: HMAC-SHA256 over an *empty* body, keyed by "timestamp\nsecret". */
async function sign(secret: string, timestamp: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(`${timestamp}\n${secret}`),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, new Uint8Array(0));
  return btoa(String.fromCharCode(...new Uint8Array(mac)));
}

export interface NotifyEnv {
  LARK_WEBHOOK_URL?: string;
  LARK_WEBHOOK_SECRET?: string;
  PUBLIC_SITE_URL?: string;
}

/** Where a request came from, as far as Cloudflare can tell. */
function describe(request: Request): string {
  const cf = (request.cf ?? {}) as { country?: string; city?: string; asOrganization?: string };
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const where = [cf.city, cf.country].filter(Boolean).join(', ');
  const ua = request.headers.get('User-Agent') ?? 'unknown';
  return [
    `IP: ${ip}`,
    where && `Location: ${where}`,
    cf.asOrganization && `Network: ${cf.asOrganization}`,
    // Long UA strings make the card unreadable on a phone, which is where it is read.
    `Client: ${ua.length > 120 ? ua.slice(0, 120) + '…' : ua}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Post a plain-text message. Failures are swallowed on purpose: a chat webhook being
 * down, rate-limited or misconfigured must never turn into a failed sign-in.
 */
async function post(env: NotifyEnv, text: string): Promise<void> {
  const url = env.LARK_WEBHOOK_URL;
  if (!url) return;
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const body: Record<string, unknown> = { msg_type: 'text', content: { text } };
  if (env.LARK_WEBHOOK_SECRET) {
    body.timestamp = timestamp;
    body.sign = await sign(env.LARK_WEBHOOK_SECRET, timestamp);
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    // Lark answers 200 with a non-zero `code` when the signature is wrong, so a bad
    // secret looks like success at the HTTP layer. Read the body to catch that.
    if (res.ok) {
      const json = (await res.json().catch(() => null)) as { code?: number; msg?: string } | null;
      if (json && json.code !== 0) console.warn(`Lark rejected the message: ${json.code} ${json.msg ?? ''}`);
    } else {
      console.warn(`Lark webhook returned HTTP ${res.status}`);
    }
  } catch (e) {
    console.warn('Lark webhook failed:', e instanceof Error ? e.message : e);
  }
}

/** Someone signed in to the console. */
export function notifySignIn(env: NotifyEnv, request: Request): Promise<void> {
  const site = env.PUBLIC_SITE_URL ?? new URL(request.url).origin;
  return post(env, `🔓 agents sign-in\n\n${site}\n${describe(request)}`);
}

/** Failed sign-ins just crossed the rate limit — fires at most once per window. */
export function notifyBlocked(env: NotifyEnv, request: Request): Promise<void> {
  const site = env.PUBLIC_SITE_URL ?? new URL(request.url).origin;
  return post(env, `⚠️ agents: repeated failed sign-ins, now rate-limited\n\n${site}\n${describe(request)}`);
}
