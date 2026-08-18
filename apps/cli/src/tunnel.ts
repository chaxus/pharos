/**
 * Preview tunnel: fetch the local dev server on the browser's behalf.
 *
 * The caller passes its own send function rather than importing one, so this module holds
 * no connection state and can be exercised without a socket.
 */
import type { CliToRelay, RelayToCli } from '@alixex/agents-protocol';

/**
 * Largest preview response body this can carry back.
 *
 * Bounded by the relay, not by us: a Durable Object WebSocket frame caps at 1 MiB and
 * **silently drops** anything larger. The body rides inside a JSON envelope as base64, which
 * inflates it by a third, so the real ceiling is about (1 MiB − envelope) × ¾.
 *
 * This used to be 8 MiB, which meant anything between here and there was dropped without a
 * word: the browser sat until the 20-second timeout and was then told the device might be
 * offline or the port wrong — while the device was fine and the port was right. Refusing at
 * the true limit turns a misleading hang into an accurate answer.
 */
export const TUNNEL_BODY_LIMIT = 750_000;

export async function tunnel(
  msg: Extract<RelayToCli, { t: 'http.req' }>,
  send: (msg: CliToRelay) => void,
): Promise<void> {
  const respond = (status: number, headers: Record<string, string>, body: Uint8Array) =>
    send({ t: 'http.res', reqId: msg.reqId, status, headers, bodyB64: Buffer.from(body).toString('base64') });
  try {
    const init: RequestInit = {
      method: msg.method,
      headers: msg.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    };
    if (msg.bodyB64 && msg.method !== 'GET' && msg.method !== 'HEAD') {
      init.body = Buffer.from(msg.bodyB64, 'base64');
    }
    const res = await fetch(`http://127.0.0.1:${msg.port}${msg.path}`, init);
    const body = new Uint8Array(await res.arrayBuffer());
    if (body.length > TUNNEL_BODY_LIMIT) {
      // Say what actually happened and what it applies to. "Too large" alone reads as a bug
      // in the page; naming the path and the ceiling makes it obvious this is the tunnel's
      // limit and which asset tripped it.
      const kb = Math.round(body.length / 1024);
      const capKb = Math.round(TUNNEL_BODY_LIMIT / 1024);
      return respond(
        502,
        { 'content-type': 'text/plain; charset=utf-8' },
        new TextEncoder().encode(
          `Preview tunnel: ${msg.path} is ${kb} KB, over the ${capKb} KB per-response limit.\n` +
            `The relay carries each response in a single WebSocket frame, which caps at 1 MiB.\n` +
            `Dev-server code and styles fit; large media does not — open it directly on the machine.`,
        ),
      );
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    respond(res.status, headers, body);
  } catch (e) {
    respond(
      502,
      { 'content-type': 'text/plain; charset=utf-8' },
      new TextEncoder().encode(`Could not reach local port ${msg.port}: ${e instanceof Error ? e.message : e}`),
    );
  }
}
