/**
 * Liveness for the relay socket: keep it warm, and notice when it is only pretending.
 *
 * Pinging was already here, with the right reason — NATs and proxies drop idle sockets, and
 * Cloudflare answers a ping at the edge without waking the Durable Object. What was missing
 * is the other half: **nothing checked that a pong came back**.
 *
 * That gap is not theoretical. Measured on a machine running Clash in TUN/fake-IP mode, where
 * `agents.example.com` resolves into 198.18.0.0/15 and every byte goes through a local tunnel:
 * when the proxy rebuilt that tunnel, the TCP connection to the fake IP stayed ESTABLISHED
 * while the upstream was gone. `ping()` then wrote into a dead pipe — no error, no `close`
 * event, no reconnect. The device logged "Connected" and stayed that way indefinitely, while
 * the relay had long since dropped the socket and answered every dispatch with
 * "device … is offline". Both sides were telling the truth; only the device was wrong.
 *
 * So a ping now has to be answered. An unanswered one terminates the socket, which emits
 * `close`, which is where the existing backoff reconnect already lives — this adds a way to
 * *notice*, not a second way to recover.
 *
 * Detection takes between one and two intervals: a ping goes out, and the next tick asks
 * whether anything came back. That is deliberately slower than it could be. A device that
 * tears its own connection down on one late pong is worse than one that waits another
 * thirty seconds, because the reconnect costs a round trip and this runs on laptop wifi.
 */

/** The slice of `ws.WebSocket` this needs, so a test can pass a fake with no network. */
export interface HeartbeatSocket {
  ping(): void;
  /** Destroys the socket without a closing handshake — the point is that the peer is gone. */
  terminate(): void;
  on(event: 'pong', listener: () => void): unknown;
}

export const HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Start pinging `sock`, terminating it when a ping goes unanswered.
 *
 * Returns the stopper; call it from the socket's `close` handler, or the interval outlives
 * the connection it was watching.
 */
export function startHeartbeat(sock: HeartbeatSocket, intervalMs: number = HEARTBEAT_INTERVAL_MS): () => void {
  // Starts true so the first tick pings rather than immediately declaring the socket dead.
  let answered = true;
  sock.on('pong', () => {
    answered = true;
  });

  const timer = setInterval(() => {
    if (!answered) {
      // Open here, dead upstream. Terminate rather than close(): a closing handshake needs a
      // peer that answers, and the whole point is that nothing is answering.
      sock.terminate();
      return;
    }
    answered = false;
    sock.ping();
  }, intervalMs);

  return () => clearInterval(timer);
}
