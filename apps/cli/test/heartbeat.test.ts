/**
 * The failure this exists for: a socket that is open locally and dead upstream.
 *
 * A proxy in fake-IP mode can rebuild its tunnel and leave the local TCP connection
 * ESTABLISHED with nothing behind it. Pings then vanish silently — no error, no close — and
 * before this the device would sit there logging "Connected" forever while the relay
 * answered every dispatch with "device … is offline".
 *
 * Fake timers throughout: the real interval is 30s, and a test that waits for it is a test
 * nobody runs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startHeartbeat, HEARTBEAT_INTERVAL_MS, type HeartbeatSocket } from '../src/heartbeat.ts';

/** A socket that records what was done to it and lets a test decide whether pongs come back. */
function fakeSocket() {
  let onPong: (() => void) | null = null;
  const calls = { ping: 0, terminate: 0 };
  const sock: HeartbeatSocket = {
    ping: () => {
      calls.ping++;
    },
    terminate: () => {
      calls.terminate++;
    },
    on: (_event, listener) => {
      onPong = listener;
      return sock;
    },
  };
  /** What the relay would do: answer the ping. */
  return { sock, calls, pong: () => onPong?.() };
}

describe('startHeartbeat', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('pings on the first tick rather than declaring a fresh socket dead', () => {
    const { sock, calls } = fakeSocket();
    startHeartbeat(sock);

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(calls.ping).toBe(1);
    expect(calls.terminate).toBe(0);
  });

  it('keeps pinging a socket that answers, and never terminates it', () => {
    const { sock, calls, pong } = fakeSocket();
    startHeartbeat(sock);

    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
      pong();
    }
    expect(calls.ping).toBe(10);
    expect(calls.terminate).toBe(0);
  });

  // The regression. Nothing answers, and the socket must not survive it.
  it('terminates a socket whose pings go unanswered', () => {
    const { sock, calls } = fakeSocket();
    startHeartbeat(sock);

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS); // ping goes out
    expect(calls.terminate).toBe(0); // one missed pong is not yet proof
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS); // nothing came back
    expect(calls.terminate).toBe(1);
  });

  it('does not keep pinging after it gave up', () => {
    const { sock, calls } = fakeSocket();
    startHeartbeat(sock);

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 3);
    // One ping, then the tick that found it unanswered. Terminate emits `close`, which is
    // what stops the interval in the caller; the next tick must not ping a dead socket.
    expect(calls.ping).toBe(1);
  });

  it('recovers if a late pong arrives before the deciding tick', () => {
    const { sock, calls, pong } = fakeSocket();
    startHeartbeat(sock);

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    pong(); // slow, but it answered
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(calls.terminate).toBe(0);
    expect(calls.ping).toBe(2);
  });

  it('stops the interval when the caller stops it, so a closed socket is left alone', () => {
    const { sock, calls } = fakeSocket();
    const stop = startHeartbeat(sock);

    stop();
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS * 5);
    expect(calls.ping).toBe(0);
    expect(calls.terminate).toBe(0);
  });
});
