/**
 * Production readback — ask a running deployment whether it still behaves.
 *
 * A deploy that works the afternoon you ship it and breaks the next morning is the ordinary
 * way a self-hosted project dies: nobody is watching, and the failure is silent. Every check
 * here is one whose breakage would look like nothing at all — an endpoint that starts
 * answering unauthenticated callers, a console that becomes indexable, a landing page that
 * quietly 500s.
 *
 * **No credentials.** Every assertion is about what the deployment does for a stranger, which
 * is both the security-critical half and the half a scheduled job can make without holding a
 * secret. Anything requiring a session is deliberately out of scope: a readback that needs a
 * key is a readback that stops running the first time the key rotates.
 *
 *   node scripts/readback.mjs https://agents.example.com
 *
 * Exits non-zero on the first broken invariant, listing every failure.
 */

const TIMEOUT_MS = 15_000;

/**
 * Run every check against one deployment.
 *
 * Exported so a test can drive it at a local server standing in for production — the checks
 * are only worth having if breaking each invariant is known to turn one of them red.
 *
 * @param {string} baseUrl
 * @returns {Promise<{name: string, ok: boolean, detail: string}[]>}
 */
export async function runReadback(baseUrl) {
  const base = baseUrl.replace(/\/$/, '');
  const results = [];

  /** Record one assertion. `detail` is shown only when it fails, so a green run stays quiet. */
  function check(name, ok, detail = '') {
    results.push({ name, ok, detail });
  }

  async function get(path, init = {}) {
    // Every fetch is bounded: a readback that hangs is a readback that never reports.
    const res = await fetch(`${base}${path}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...init,
    });
    const body = res.headers.get('content-type')?.includes('application/json')
      ? await res.json().catch(() => null)
      : await res.text().catch(() => '');
    return { status: res.status, headers: res.headers, body };
  }

  try {
    // ── The site is up at all ───────────────────────────────────────────────
    const landing = await get('/');
    check('landing page answers', landing.status === 200, landing.error ?? `got ${landing.status}`);

    // ── Indexing is opt-in, and the console is never indexable ──────────────
    // Whether `/` may be indexed depends on PUBLIC_SITE_URL, which this script cannot read,
    // so the pair is checked for consistency instead of for one fixed answer: robots.txt and
    // the landing page's own tag have to agree. They drift apart silently, and the failure
    // shows up weeks later as a deployment nobody meant to publish.
    const robots = await get('/robots.txt');
    const robotsAllows = robots.status === 200 && !/^Disallow:\s*\/\s*$/m.test(String(robots.body));
    const landingNoindex = /name=["']robots["'][^>]*noindex/i.test(String(landing.body));
    check(
      'robots.txt and the landing page agree on indexing',
      robotsAllows !== landingNoindex,
      robotsAllows
        ? 'robots.txt opens the site but the page still says noindex'
        : 'page is indexable but robots.txt disallows',
    );

    const app = await get('/app');
    check(
      'the console is noindex on every deployment',
      app.status !== 200 || /name=["']robots["'][^>]*noindex/i.test(String(app.body)),
      `/app answered ${app.status} without a noindex tag`,
    );

    // ── A stranger is refused everywhere it matters ─────────────────────────
    // These are the invariants whose breakage is catastrophic and invisible: the whole product
    // is "a remote agent can run commands on your computer", gated by one shared key.
    for (const path of ['/api/devices', '/api/me']) {
      const res = await get(path);
      check(`${path} refuses an unauthenticated caller`, res.status === 401 || res.status === 403, `got ${res.status}`);
    }

    const ws = await get('/ws?role=web');
    check(
      'the WebSocket endpoint refuses an unauthenticated upgrade',
      ws.status >= 400 || ws.status === 0,
      `got ${ws.status}`,
    );

    const login = await get('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: 'definitely-not-the-key' }),
    });
    check('a wrong access key is rejected', login.status !== 204, `login answered ${login.status} to a bogus key`);

    // ── The public config endpoint still parses ─────────────────────────────
    // The login screen renders from it; a shape change here blanks the sign-in buttons without
    // any error a visitor could report.
    const config = await get('/api/config');
    check(
      '/api/config returns the sign-in provider shape',
      config.status === 200 && config.body !== null && 'githubAuthUrl' in config.body,
      `status ${config.status}, body ${JSON.stringify(config.body)?.slice(0, 120)}`,
    );
  } catch (e) {
    check('readback completed', false, e instanceof Error ? e.message : String(e));
  }

  return results;
}

// Direct invocation: report and set the exit code. Imported: the caller owns both.
if (import.meta.main) {
  const target = (process.argv[2] ?? '').replace(/\/$/, '');
  if (!target) {
    console.error('usage: node scripts/readback.mjs <base-url>');
    process.exit(2);
  }
  const results = await runReadback(target);
  const failed = results.filter((r) => !r.ok);
  for (const r of results) console.log(`${r.ok ? '  ok  ' : ' FAIL '} ${r.name}${r.ok ? '' : ` — ${r.detail}`}`);
  console.log(`\nreadback: ${results.length - failed.length}/${results.length} passed against ${target}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
