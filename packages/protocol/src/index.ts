/**
 * agents wire protocol — the single source of truth for every WebSocket message
 * exchanged between the browser, the relay and the device CLI.
 *
 * Topology:
 *   browser  <--WSS-->  relay (CF Worker + DO)  <--WSS (outbound)-->  device CLI
 *
 * The relay routes by deviceId and fans session events out to every browser.
 * Convention: every frame is a JSON object with a `t` discriminant field.
 *
 * The message shapes live in ./control.ts; this file is the entry point plus the
 * one shared helper. (A previous generation carried a second, pty/ttyd protocol
 * here — it went away with the Rust relay and the terminal web app; see
 * notes/implemented/architecture/2026-08-02-pivot-to-cloudflare.)
 */
export * from './control.ts';
export * from './e2e.ts';
export * from './vnext.ts';

/** Safely parse an incoming string as a message for one direction; returns null on failure. */
export function parseMessage<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
