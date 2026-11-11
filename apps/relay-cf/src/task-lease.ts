/**
 * Durable Object task leases — multi-device claim without file locking.
 * CAS on version; expired rows are free for anyone.
 */
export type LeaseRow = {
  taskId: string;
  deviceId: string;
  until: number;
  version: number;
};

export type LeaseResult =
  | { ok: true; taskId: string; deviceId: string; until: number; version: number }
  | { ok: false; taskId: string; reason: string; holder?: string; until?: number };

export class TaskLeases {
  constructor(private readonly sql: SqlStorage) {}

  init(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS task_leases (
        task_id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        until_ms INTEGER NOT NULL,
        version INTEGER NOT NULL
      );
    `);
  }

  get(taskId: string): LeaseRow | null {
    const row = this.sql
      .exec<{ task_id: string; device_id: string; until_ms: number; version: number }>(
        `SELECT task_id, device_id, until_ms, version FROM task_leases WHERE task_id = ?`,
        taskId,
      )
      .toArray()[0];
    if (!row) return null;
    return { taskId: row.task_id, deviceId: row.device_id, until: row.until_ms, version: row.version };
  }

  /** Claim or renew when free / expired / already held by this device. */
  claim(taskId: string, deviceId: string, ttlMs: number, now = Date.now()): LeaseResult {
    const until = now + Math.max(5_000, ttlMs);
    const cur = this.get(taskId);
    if (cur && cur.until > now && cur.deviceId !== deviceId) {
      return { ok: false, taskId, reason: 'held', holder: cur.deviceId, until: cur.until };
    }
    const version = (cur?.version ?? 0) + 1;
    this.sql.exec(
      `INSERT INTO task_leases (task_id, device_id, until_ms, version) VALUES (?, ?, ?, ?)
       ON CONFLICT(task_id) DO UPDATE SET
         device_id = excluded.device_id,
         until_ms = excluded.until_ms,
         version = excluded.version
       WHERE task_leases.device_id = ? OR task_leases.until_ms <= ?`,
      taskId,
      deviceId,
      until,
      version,
      deviceId,
      now,
    );
    const after = this.get(taskId);
    if (!after || after.deviceId !== deviceId) {
      return {
        ok: false,
        taskId,
        reason: 'race',
        ...(after ? { holder: after.deviceId, until: after.until } : {}),
      };
    }
    return { ok: true, taskId, deviceId, until: after.until, version: after.version };
  }

  release(taskId: string, deviceId: string, now = Date.now()): LeaseResult {
    const cur = this.get(taskId);
    if (!cur) return { ok: true, taskId, deviceId, until: now, version: 0 };
    if (cur.deviceId !== deviceId && cur.until > now) {
      return { ok: false, taskId, reason: 'held', holder: cur.deviceId, until: cur.until };
    }
    this.sql.exec(`DELETE FROM task_leases WHERE task_id = ? AND device_id = ?`, taskId, deviceId);
    return { ok: true, taskId, deviceId, until: now, version: cur.version };
  }

  /** Drop expired rows so the table stays small. */
  reap(now = Date.now()): number {
    this.sql.exec(`DELETE FROM task_leases WHERE until_ms <= ?`, now);
    return 0;
  }
}
