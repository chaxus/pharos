/**
 * The preview tunnel, against a real local server.
 *
 * The behaviour worth pinning is the size ceiling. It used to be 8 MiB while the relay
 * silently dropped anything over ~1 MiB, so a large asset produced no response at all:
 * the browser sat for 20 seconds and was then told the device might be offline — while the
 * device was fine. The fix was to refuse at the true limit with an accurate message, and
 * that only stays fixed if something checks the refusal.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { CliToRelay, RelayToCli } from '@alixex/agents-protocol';
import { tunnel, TUNNEL_BODY_LIMIT } from '../src/tunnel.ts';

type HttpReq = Extract<RelayToCli, { t: 'http.req' }>;
type HttpRes = Extract<CliToRelay, { t: 'http.res' }>;

/**
 * Fixed, not derived from TUNNEL_BODY_LIMIT: a payload sized off the constant grows with it,
 * so raising the limit would keep every assertion green — a guard that cannot fail.
 * 900 KB is under the relay's 1 MiB frame only until base64 inflates it by a third, which is
 * exactly the range that used to be dropped in silence.
 */
const OVERSIZE_BYTES = 900_000;

let server: Server;
let port: number;

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/big') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(Buffer.alloc(OVERSIZE_BYTES));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain', 'x-from': 'dev-server' });
    res.end('hello');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});

/** Run one request through the tunnel and hand back the single response it sends. */
async function roundTrip(req: Partial<HttpReq>): Promise<HttpRes> {
  const sent: CliToRelay[] = [];
  await tunnel(
    { t: 'http.req', reqId: 'r1', method: 'GET', path: '/', headers: {}, port, ...req } as HttpReq,
    (msg) => sent.push(msg),
  );
  expect(sent).toHaveLength(1);
  return sent[0] as HttpRes;
}

const bodyOf = (res: HttpRes): string => Buffer.from(res.bodyB64, 'base64').toString('utf8');

describe('preview tunnel', () => {
  it('keeps the ceiling under what a WebSocket frame can actually carry', () => {
    // base64 inflates by 4/3, and the relay's Durable Object frame caps at 1 MiB and drops
    // anything larger without a word. Anything at or above that is not a tunable.
    expect(TUNNEL_BODY_LIMIT * (4 / 3)).toBeLessThan(1024 * 1024);
  });

  it('passes a normal response through with its headers', async () => {
    const res = await roundTrip({ path: '/' });
    expect(res.status).toBe(200);
    expect(res.headers['x-from']).toBe('dev-server');
    expect(bodyOf(res)).toBe('hello');
  });

  it('refuses a body over the frame limit instead of letting the relay drop it', async () => {
    const res = await roundTrip({ path: '/big' });
    expect(res.status).toBe(502);
    // The message has to name the path and the ceiling: "too large" alone reads as a bug
    // in the page rather than a limit of the tunnel.
    const body = bodyOf(res);
    expect(body).toContain('/big');
    expect(body).toContain(String(Math.round(TUNNEL_BODY_LIMIT / 1024)));
  });

  it('reports an unreachable port rather than hanging', async () => {
    // Port 1 is privileged and nothing listens on it, so the connection is refused at once.
    const res = await roundTrip({ port: 1 });
    expect(res.status).toBe(502);
    expect(bodyOf(res)).toContain('Could not reach local port 1');
  });
});
