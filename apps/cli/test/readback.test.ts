/**
 * The production readback, against a server standing in for a deployment.
 *
 * A monitor nobody has broken on purpose is a monitor that reports green because it asks
 * nothing. Each case here takes a correct deployment, breaks exactly one invariant, and
 * requires the readback to notice — the same discipline the repository's other guards follow.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
// The script lives at the repository root; it exports its checks so they can be driven here.
import { runReadback } from '../../../scripts/readback.mjs';

/** Which invariant the fixture should violate; `none` serves a healthy deployment. */
type Break = 'none' | 'landing-down' | 'console-indexable' | 'api-open' | 'ws-open' | 'key-accepted' | 'config-shape';

let server: Server;
let base: string;
let broken: Break = 'none';

const NOINDEX = '<meta name="robots" content="noindex">';

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? '/';
    const send = (status: number, body: string, type = 'text/html') => {
      res.writeHead(status, { 'content-type': type });
      res.end(body);
    };

    if (url === '/') {
      if (broken === 'landing-down') return send(500, 'boom');
      // Healthy default: private deployment — page says noindex and robots.txt agrees.
      return send(200, `<html><head>${NOINDEX}</head><body>landing</body></html>`);
    }
    if (url === '/robots.txt') return send(200, 'User-agent: *\nDisallow: /', 'text/plain');
    if (url === '/app') {
      return send(
        200,
        broken === 'console-indexable' ? '<html><head></head></html>' : `<html><head>${NOINDEX}</head></html>`,
      );
    }
    if (url === '/api/devices' || url === '/api/me') {
      return broken === 'api-open' ? send(200, '{"devices":[]}', 'application/json') : send(401, 'no');
    }
    if (url.startsWith('/ws')) return broken === 'ws-open' ? send(200, 'welcome') : send(401, 'no');
    if (url === '/api/login') {
      if (broken === 'key-accepted') {
        res.writeHead(204);
        return res.end();
      }
      return send(401, 'no');
    }
    if (url === '/api/config') {
      const body = broken === 'config-shape' ? '{"providers":[]}' : '{"githubAuthUrl":null,"googleAuthUrl":null}';
      return send(200, body, 'application/json');
    }
    return send(404, 'nope');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});

const failures = async (which: Break): Promise<string[]> => {
  broken = which;
  const results = await runReadback(base);
  broken = 'none';
  return results.filter((r: { ok: boolean }) => !r.ok).map((r: { name: string }) => r.name);
};

describe('production readback', () => {
  it('passes a healthy deployment', async () => {
    expect(await failures('none')).toEqual([]);
  });

  it.each([
    ['landing-down', 'landing page answers'],
    ['console-indexable', 'the console is noindex on every deployment'],
    ['api-open', '/api/devices refuses an unauthenticated caller'],
    ['ws-open', 'the WebSocket endpoint refuses an unauthenticated upgrade'],
    ['key-accepted', 'a wrong access key is rejected'],
    ['config-shape', '/api/config returns the sign-in provider shape'],
  ] as const)('notices when %s', async (which, expected) => {
    expect(await failures(which)).toContain(expected);
  });

  it('reports every check rather than stopping at the first failure', async () => {
    // A monitor that aborts on the first problem hides the other five, and the one it shows
    // is rarely the one that explains the outage.
    expect((await failures('api-open')).length).toBeGreaterThanOrEqual(2);
  });

  it('fails loudly when the deployment is unreachable', async () => {
    const results = await runReadback('http://127.0.0.1:1');
    expect(results.some((r: { ok: boolean }) => !r.ok)).toBe(true);
  });
});
