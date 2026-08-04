/**
 * Every SQL statement the Hub runs, behind named methods.
 *
 * Keeping storage separate from routing means the size/retention rules
 * (byte budget, per-session cap, text truncation) live in one place instead of
 * being sprinkled through the socket handlers — and they are exactly the rules
 * that fail *silently* when wrong, so they deserve their own file.
 */
import type {
  SessionEvent,
  SessionSummary,
  DeviceSummary,
  PermissionRequest,
  SessionStatus,
  AgentProfileSummary,
} from '@alixex/agents-protocol';

/** Newest sessions returned in a board snapshot. */
const SNAPSHOT_SESSION_LIMIT = 50;
/**
 * Byte ceiling for one sess.load reply.
 * A Durable Object WebSocket frame caps at 1 MiB and **silently drops** anything
 * larger — the page just renders blank with no error. So we return less rather
 * than risk that: walk back from the newest event until the budget is spent.
 */
const HISTORY_BYTE_BUDGET = 700_000;
/** One oversized tool output must not crowd out the rest of the history. */
const EVENT_TEXT_CAP = 20_000;
/** Rolling per-session cap so a long-lived session can't grow storage forever. */
const EVENTS_PER_SESSION_CAP = 1500;
/** Failed logins older than this stop counting toward the limit. */
const LOGIN_WINDOW_MS = 10 * 60_000;
const LOGIN_MAX_FAILS = 10;

/** Index signature is required by SqlStorage's row generic. */
interface StoredSessionRow extends Record<string, SqlStorageValue> {
  session_id: string;
  device_id: string;
  cwd: string;
  title: string;
  status: string;
  updated_at: number;
  pending: string | null;
  profile: string | null;
}

/**
 * Outcome of a failed sign-in.
 *
 * `justBlocked` is separated from `blocked` so a notification can fire on the *transition*
 * only. Alerting on every attempt past the threshold would hand an unauthenticated caller
 * an amplifier: one request in, one chat message out, indefinitely.
 */
export type LoginFailure = 'ok' | 'justBlocked' | 'blocked';

/** Result of a history read: events plus whether older ones were dropped. */
export interface History {
  events: SessionEvent[];
  truncated: boolean;
}

export class HubStorage {
  constructor(private readonly sql: SqlStorage) {}

  /** Create tables and patch older databases (SQLite has no ADD COLUMN IF NOT EXISTS). */
  init(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        projects TEXT NOT NULL DEFAULT '[]',
        profiles TEXT NOT NULL DEFAULT '[]',
        last_seen INTEGER NOT NULL,
        disconnected_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS sessions (
        session_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        cwd TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        pending TEXT,
        profile TEXT
      );
      CREATE TABLE IF NOT EXISTS events (
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        json TEXT NOT NULL,
        PRIMARY KEY (session_id, seq)
      );
      CREATE TABLE IF NOT EXISTS login_fails (ts INTEGER NOT NULL);
    `);
    // SQLite has no ADD COLUMN IF NOT EXISTS, so each patch is attempted and its
    // "duplicate column" error swallowed. One statement per try: a batch would skip
    // the rest of the columns the moment the first one already existed.
    for (const patch of [
      `ALTER TABLE devices ADD COLUMN disconnected_at INTEGER`,
      `ALTER TABLE devices ADD COLUMN profiles TEXT NOT NULL DEFAULT '[]'`,
      `ALTER TABLE sessions ADD COLUMN profile TEXT`,
    ]) {
      try {
        this.sql.exec(patch);
      } catch {
        /* column already there */
      }
    }
  }

  // ── Devices ───────────────────────────────────────────────────────────
  markDeviceOnline(id: string, name: string): void {
    this.sql.exec(
      `INSERT INTO devices (id, name, last_seen, disconnected_at) VALUES (?, ?, ?, NULL)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen, disconnected_at = NULL`,
      id,
      name,
      Date.now(),
    );
  }

  updateDeviceInfo(id: string, name: string, projects: string[], profiles: AgentProfileSummary[]): void {
    this.sql.exec(
      `UPDATE devices SET name = ?, projects = ?, profiles = ?, last_seen = ? WHERE id = ?`,
      name,
      JSON.stringify(projects.slice(0, 50)),
      JSON.stringify(profiles.slice(0, 20)),
      Date.now(),
      id,
    );
  }

  markDeviceDisconnected(id: string, at: number): void {
    this.sql.exec(`UPDATE devices SET last_seen = ?, disconnected_at = ? WHERE id = ?`, at, at, id);
  }

  clearDisconnected(id: string): void {
    this.sql.exec(`UPDATE devices SET disconnected_at = NULL WHERE id = ?`, id);
  }

  disconnectedDevices(): { id: string; disconnected_at: number }[] {
    return this.sql
      .exec<{ id: string; disconnected_at: number }>(
        `SELECT id, disconnected_at FROM devices WHERE disconnected_at IS NOT NULL`,
      )
      .toArray();
  }

  /** A device that never came back: its live sessions are no longer running. */
  failRunningSessions(deviceId: string, at: number): void {
    this.sql.exec(
      `UPDATE sessions SET status = 'error', pending = NULL, updated_at = ?
       WHERE device_id = ? AND status IN ('running', 'waiting')`,
      at,
      deviceId,
    );
  }

  // ── Sessions ──────────────────────────────────────────────────────────
  createSession(sessionId: string, deviceId: string, cwd: string, title: string, profile?: string): void {
    this.sql.exec(
      `INSERT INTO sessions (session_id, device_id, cwd, title, status, updated_at, pending, profile)
       VALUES (?, ?, ?, ?, 'running', ?, NULL, ?)
       ON CONFLICT(session_id) DO NOTHING`,
      sessionId,
      deviceId,
      cwd,
      title,
      Date.now(),
      profile ?? null,
    );
  }

  /**
   * One session row, for a `sess.update` delta.
   *
   * Deliberately not `snapshot()` filtered down: this reads a single row by primary key,
   * where a snapshot reads every device plus the newest 50 sessions. Status changes are the
   * most frequent event there is, so the difference is most of this object's read budget.
   */
  sessionSummary(sessionId: string): SessionSummary | null {
    const rows = this.sql
      .exec<StoredSessionRow>(
        `SELECT session_id, device_id, cwd, title, status, updated_at, pending, profile
         FROM sessions WHERE session_id = ?`,
        sessionId,
      )
      .toArray();
    const s = rows[0];
    if (!s) return null;
    return {
      sessionId: s.session_id,
      deviceId: s.device_id,
      cwd: s.cwd,
      title: s.title,
      status: s.status as SessionStatus,
      updatedAt: s.updated_at,
      pending: s.pending ? (JSON.parse(s.pending) as PermissionRequest) : null,
      ...(s.profile ? { profile: s.profile } : {}),
    };
  }

  sessionCwd(sessionId: string): string {
    const rows = this.sql.exec<{ cwd: string }>(`SELECT cwd FROM sessions WHERE session_id = ?`, sessionId).toArray();
    return rows[0]?.cwd ?? '';
  }

  touchSession(sessionId: string, at: number): void {
    this.sql.exec(`UPDATE sessions SET updated_at = ? WHERE session_id = ?`, at, sessionId);
  }

  setSessionStatus(sessionId: string, status: SessionStatus, pending: PermissionRequest | null | undefined): void {
    const now = Date.now();
    if (pending === undefined) {
      this.sql.exec(`UPDATE sessions SET status = ?, updated_at = ? WHERE session_id = ?`, status, now, sessionId);
    } else {
      this.sql.exec(
        `UPDATE sessions SET status = ?, pending = ?, updated_at = ? WHERE session_id = ?`,
        status,
        pending ? JSON.stringify(pending) : null,
        now,
        sessionId,
      );
    }
  }

  /** Fill in a title from the first user message, without overwriting a real one. */
  titleFromFirstMessage(sessionId: string, text: string): void {
    this.sql.exec(
      `UPDATE sessions SET title = ? WHERE session_id = ? AND (title = '' OR title = '(session)')`,
      text.slice(0, 80),
      sessionId,
    );
  }

  // ── Events ────────────────────────────────────────────────────────────
  /** Append an event (truncating oversized text) and trim the oldest ones. */
  appendEvent(sessionId: string, event: SessionEvent): SessionEvent {
    const capped = capEvent(event);
    const seq = this.sql
      .exec<{ next: number }>(`SELECT COALESCE(MAX(seq), -1) + 1 AS next FROM events WHERE session_id = ?`, sessionId)
      .one().next;
    this.sql.exec(
      `INSERT INTO events (session_id, seq, json) VALUES (?, ?, ?)`,
      sessionId,
      seq,
      JSON.stringify(capped),
    );
    if (seq >= EVENTS_PER_SESSION_CAP) {
      this.sql.exec(`DELETE FROM events WHERE session_id = ? AND seq <= ?`, sessionId, seq - EVENTS_PER_SESSION_CAP);
    }
    return capped;
  }

  /** Newest-first walk under a byte budget, returned in chronological order. */
  history(sessionId: string): History {
    const rows = this.sql
      .exec<{ json: string }>(`SELECT json FROM events WHERE session_id = ? ORDER BY seq DESC`, sessionId)
      .toArray();
    const events: SessionEvent[] = [];
    let bytes = 0;
    for (const r of rows) {
      bytes += r.json.length;
      if (bytes > HISTORY_BYTE_BUDGET) break;
      events.push(JSON.parse(r.json) as SessionEvent);
    }
    events.reverse();
    return { events, truncated: events.length < rows.length };
  }

  // ── Snapshot ──────────────────────────────────────────────────────────
  snapshot(isOnline: (deviceId: string) => boolean): DeviceSummary[] {
    const devices = this.sql
      .exec<{ id: string; name: string; projects: string; profiles: string }>(
        `SELECT id, name, projects, profiles FROM devices ORDER BY name`,
      )
      .toArray();
    const sessions = this.sql
      .exec<StoredSessionRow>(
        `SELECT session_id, device_id, cwd, title, status, updated_at, pending, profile
         FROM sessions ORDER BY updated_at DESC LIMIT ?`,
        SNAPSHOT_SESSION_LIMIT,
      )
      .toArray();
    return devices.map((d) => ({
      id: d.id,
      name: d.name,
      online: isOnline(d.id),
      projects: JSON.parse(d.projects) as string[],
      profiles: JSON.parse(d.profiles) as AgentProfileSummary[],
      sessions: sessions
        .filter((s) => s.device_id === d.id)
        .map((s): SessionSummary => ({
          sessionId: s.session_id,
          deviceId: s.device_id,
          cwd: s.cwd,
          title: s.title,
          status: s.status as SessionStatus,
          updatedAt: s.updated_at,
          pending: s.pending ? (JSON.parse(s.pending) as PermissionRequest) : null,
          ...(s.profile ? { profile: s.profile } : {}),
        })),
    }));
  }

  // ── Login rate limit ──────────────────────────────────────────────────
  /**
   * Record a failed login and report whether the limit is now reached.
   *
   * Persisted, not held in memory: with WebSocket hibernation the DO sleeps whenever it is
   * idle and in-memory counters reset, which made an earlier version wave through a dozen
   * wrong keys in a row.
   *
   * **It stops writing once blocked**, which is the difference between a nuisance and an
   * outage. This is the only unauthenticated path that touches storage, so a flood of wrong
   * keys lands here; row writes are the scarcest daily quota (100k on the free plan), and an
   * unbounded one-write-per-guess would let a stranger exhaust it and take out the thing the
   * writes are actually for — the session history. Past the threshold every further guess is
   * a read, and the answer is 429 either way.
   */
  noteLoginFailure(): LoginFailure {
    const now = Date.now();
    this.sql.exec(`DELETE FROM login_fails WHERE ts < ?`, now - LOGIN_WINDOW_MS);
    const fails = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM login_fails`).one().n;
    if (fails >= LOGIN_MAX_FAILS) return 'blocked';
    this.sql.exec(`INSERT INTO login_fails (ts) VALUES (?)`, now);
    return fails + 1 >= LOGIN_MAX_FAILS ? 'justBlocked' : 'ok';
  }
}

/** Truncate long text before it is stored, so history stays replayable. */
function capEvent(e: SessionEvent): SessionEvent {
  const cut = (s: string) => (s.length > EVENT_TEXT_CAP ? s.slice(0, EVENT_TEXT_CAP) + '…[truncated]' : s);
  switch (e.kind) {
    case 'user':
    case 'text':
      return e.text.length > EVENT_TEXT_CAP ? { ...e, text: cut(e.text) } : e;
    case 'tool':
    case 'result':
      return e.summary.length > EVENT_TEXT_CAP ? { ...e, summary: cut(e.summary) } : e;
    case 'toolResult':
      return e.output.length > EVENT_TEXT_CAP ? { ...e, output: cut(e.output) } : e;
    default:
      return e;
  }
}
