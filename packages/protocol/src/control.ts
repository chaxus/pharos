/**
 * tether control-plane protocol (v2 — the Cloudflare stack).
 *
 * Topology:
 *   browser  <--WSS-->  relay (CF Worker + Durable Object)  <--WSS(outbound)-->  device CLI
 *
 * How this differs from the pty protocol in index.ts (v1): that one carries a
 * terminal byte stream, this one carries **structured sessions** — message
 * stream, permission prompts, task dispatch and the dev-server HTTP tunnel.
 * Consumed only from TypeScript (Worker + CLI + web); there is no Rust mirror.
 */

export const CONTROL_VERSION = 1;

export type SessionStatus = 'running' | 'waiting' | 'done' | 'error' | 'interrupted';

/** A tool call waiting on a human: the CLI's canUseTool callback is parked until this is answered. */
export interface PermissionRequest {
  requestId: string;
  tool: string;
  /** Human-readable one-liner: the command for Bash, the path for file tools, truncated JSON otherwise. */
  summary: string;
}

/**
 * One event inside a session. Both the unit of live fan-out and the unit of
 * storage (the relay appends them by seq so a page can replay the whole thing).
 */
export type SessionEvent =
  | { kind: 'user'; text: string; ts: number }
  | { kind: 'text'; text: string; ts: number }
  // id is the SDK's tool_use_id, used to pair a result back to its call
  | { kind: 'tool'; tool: string; summary: string; ts: number; id?: string }
  // Tool output, already truncated on the device (see the CLI's TOOL_RESULT_CAP)
  | { kind: 'toolResult'; id?: string; ok: boolean; output: string; ts: number }
  | { kind: 'permission'; req: PermissionRequest; ts: number }
  | { kind: 'decision'; requestId: string; allow: boolean; ts: number }
  | { kind: 'status'; status: SessionStatus; detail?: string; ts: number }
  | { kind: 'result'; ok: boolean; summary: string; costUsd?: number; durationMs?: number; ts: number };

export interface SessionSummary {
  sessionId: string;
  deviceId: string;
  cwd: string;
  /** Truncated first prompt, for the list view. */
  title: string;
  status: SessionStatus;
  updatedAt: number;
  /** Non-null means the session is parked on this approval. */
  pending: PermissionRequest | null;
}

export interface DeviceSummary {
  id: string;
  name: string;
  online: boolean;
  /** Directories the device chose to advertise; offered as a dropdown when dispatching. */
  projects: string[];
  sessions: SessionSummary[];
}

// ── Device CLI → relay ──────────────────────────────────────────────────────
export type CliToRelay =
  | { t: 'cli.hello'; name: string; projects: string[]; v: number }
  | { t: 'sess.event'; sessionId: string; cwd: string; event: SessionEvent }
  | { t: 'http.res'; reqId: string; status: number; headers: Record<string, string>; bodyB64: string }
  | { t: 'pong' };

// ── Relay → device CLI ──────────────────────────────────────────────────────
export type RelayToCli =
  | { t: 'task.new'; sessionId: string; cwd: string; prompt: string }
  | { t: 'task.msg'; sessionId: string; prompt: string }
  | { t: 'task.stop'; sessionId: string }
  | { t: 'perm.decision'; sessionId: string; requestId: string; allow: boolean }
  | {
      t: 'http.req';
      reqId: string;
      port: number;
      method: string;
      path: string;
      headers: Record<string, string>;
      bodyB64?: string;
    }
  | { t: 'ping' };

// ── Browser → relay ─────────────────────────────────────────────────────────
export type WebToRelayCtl =
  // sessionId is minted by the browser (crypto.randomUUID) so it can open the
  // session view immediately, without waiting for a round trip
  | { t: 'task.new'; sessionId: string; deviceId: string; cwd: string; prompt: string }
  | { t: 'task.msg'; deviceId: string; sessionId: string; prompt: string }
  | { t: 'task.stop'; deviceId: string; sessionId: string }
  | { t: 'perm.decision'; deviceId: string; sessionId: string; requestId: string; allow: boolean }
  | { t: 'sess.load'; sessionId: string }
  | { t: 'ping' };

// ── Relay → browser ─────────────────────────────────────────────────────────
export type RelayToWebCtl =
  | { t: 'snapshot'; devices: DeviceSummary[] }
  | { t: 'sess.event'; deviceId: string; sessionId: string; cwd: string; event: SessionEvent }
  // truncated = history was too long, only the tail was sent
  | { t: 'sess.history'; sessionId: string; events: SessionEvent[]; truncated?: boolean }
  | { t: 'error'; message: string }
  | { t: 'pong' };
