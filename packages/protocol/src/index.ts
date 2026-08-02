/**
 * agents wire protocol — the single source of truth for every WebSocket message
 * exchanged between the web app, the relay and the device agent.
 *
 * Topology:
 *   browser (web)  <--WSS-->  relay  <--WSS (outbound)-->  device agent  <-->  local ttyd
 *
 * The relay routes by deviceId and forwards terminal I/O in both directions, keyed by session sid.
 * Convention: every frame is a JSON object with a `t` discriminant field.
 *
 * Note: the relay has a Rust implementation (apps/relay-rs) whose serde structs mirror this file.
 * Keep both in sync when changing the protocol; this TS file is the source of truth.
 */

export const PROTOCOL_VERSION = 1;

/** Connection role. web = browser; agent = long-lived process on a device, dials out. */
export type Role = 'web' | 'agent';

/** Public device info (sent to the web app so the user can pick a device). */
export interface DeviceInfo {
  id: string;
  name: string;
  online: boolean;
}

// ── web → relay ────────────────────────────────────────────────────────────
export type WebToRelay =
  // Identity is settled at the **WS handshake** via `?token=` in the query string (a JWT signed by
  // an external IdP); the relay verifies it locally with RS256 to get `sub`. Frames carry no credentials.
  // (Browsers cannot set custom headers on a WebSocket, hence the query string; HTTP APIs use Bearer.)
  | { t: 'web.hello'; v: number }
  | { t: 'pty.open'; deviceId: string; sid: string; cols: number; rows: number; session?: string; cwd?: string }
  | { t: 'pty.input'; sid: string; data: string }
  | { t: 'pty.resize'; sid: string; cols: number; rows: number }
  | { t: 'pty.close'; sid: string }
  | { t: 'ping' };

// ── relay → web ────────────────────────────────────────────────────────────
export type RelayToWeb =
  | { t: 'web.ready'; devices: DeviceInfo[] }
  | { t: 'devices'; devices: DeviceInfo[] }
  | { t: 'pty.data'; sid: string; data: string }
  | { t: 'pty.exit'; sid: string; code: number }
  | { t: 'error'; sid?: string; message: string }
  | { t: 'pong' };

// ── device agent → relay ───────────────────────────────────────────────────
export type AgentToRelay =
  // token = a per-device, independently revocable DEVICE_TOKEN; the relay looks it up to resolve
  // (userId, deviceId, name). The self-reported deviceId/name are kept for compatibility and ignored.
  | { t: 'agent.hello'; deviceId: string; name: string; token: string; v: number }
  | { t: 'pty.data'; sid: string; data: string }
  | { t: 'pty.exit'; sid: string; code: number }
  | { t: 'pong' };

// ── relay → device agent ───────────────────────────────────────────────────
export type RelayToAgent =
  | { t: 'pty.open'; sid: string; cols: number; rows: number; session?: string; cwd?: string }
  | { t: 'pty.input'; sid: string; data: string }
  | { t: 'pty.resize'; sid: string; cols: number; rows: number }
  | { t: 'pty.close'; sid: string }
  | { t: 'ping' };

// v2 control-plane protocol (the Cloudflare pivot: structured sessions, dispatch, approvals,
// preview tunnels). See ./control.ts and changelog/2026-08-02-pivot-to-cloudflare.
export * from './control.ts';

/** Safely parse an incoming string as a message for one direction; returns null on failure. */
export function parseMessage<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
