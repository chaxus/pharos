/**
 * CF Free TARGET discipline (aligned with noop cloud/src/budget.ts):
 * FREE is Cloudflare's daily account caps; TARGET is a fifth so a shared account
 * survives a busy day. Steady state must stay under TARGET; shed push/history
 * past the target fraction — never shed auth or durable event appends for truth.
 *
 * Override per-deployment via env if needed.
 */

/** Cloudflare Workers Free plan (account / day; storage is a total). */
export const FREE = {
  requests: 100_000,
  rowsRead: 5_000_000,
  rowsWritten: 100_000,
  storageBytes: 5_000_000_000,
} as const;

/** One fifth of FREE — agents' own steady-state ceiling. */
export const TARGET = {
  requests: 20_000,
  rowsRead: 1_000_000,
  rowsWritten: 20_000,
  storageBytes: 500_000_000,
} as const;

export type BudgetCounters = {
  day: string;
  eventWrites: number;
  pushSends: number;
  historyReads: number;
};

export type BudgetLimits = {
  /** Target fraction of the hard caps (noop-style). Default 0.2 (= TARGET/FREE). */
  targetRatio: number;
  maxEventWritesPerDay: number;
  maxPushSendsPerDay: number;
  maxHistoryReadsPerDay: number;
};

export type BudgetOp = 'event' | 'push' | 'history';

export const DEFAULT_BUDGET_LIMITS: BudgetLimits = {
  targetRatio: 0.2,
  // Event writes ≈ DO row writes; keep TARGET.rowsWritten as the hard daily budget.
  maxEventWritesPerDay: TARGET.rowsWritten,
  // Push is expensive relative to Free notification volume — stay tiny.
  maxPushSendsPerDay: 2_000,
  maxHistoryReadsPerDay: Math.floor(TARGET.rowsRead / 50),
};

export function utcDay(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function targetFor(limits: BudgetLimits, hard: number): number {
  return Math.floor(hard * limits.targetRatio);
}

/** Whether this op should be shed (skipped) under current counters. */
export function shouldShed(op: BudgetOp, counters: BudgetCounters, limits: BudgetLimits): boolean {
  const c = counters;
  switch (op) {
    case 'event':
      return c.eventWrites >= targetFor(limits, limits.maxEventWritesPerDay);
    case 'push':
      return c.pushSends >= targetFor(limits, limits.maxPushSendsPerDay);
    case 'history':
      return c.historyReads >= targetFor(limits, limits.maxHistoryReadsPerDay);
  }
}

export class HubBudget {
  constructor(
    private readonly sql: SqlStorage,
    private readonly limits: BudgetLimits = DEFAULT_BUDGET_LIMITS,
  ) {}

  init(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS budget_day (
        day TEXT PRIMARY KEY,
        event_writes INTEGER NOT NULL DEFAULT 0,
        push_sends INTEGER NOT NULL DEFAULT 0,
        history_reads INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  private ensureDay(day: string): void {
    this.sql.exec(
      `INSERT INTO budget_day (day, event_writes, push_sends, history_reads) VALUES (?, 0, 0, 0)
       ON CONFLICT(day) DO NOTHING`,
      day,
    );
  }

  snapshot(now = Date.now()): BudgetCounters {
    const day = utcDay(now);
    this.ensureDay(day);
    const row = this.sql
      .exec<{ event_writes: number; push_sends: number; history_reads: number }>(
        `SELECT event_writes, push_sends, history_reads FROM budget_day WHERE day = ?`,
        day,
      )
      .toArray()[0]!;
    return {
      day,
      eventWrites: row.event_writes,
      pushSends: row.push_sends,
      historyReads: row.history_reads,
    };
  }

  /** Always count; used for durable event writes that must not shed. */
  record(op: BudgetOp, now = Date.now()): void {
    const snap = this.snapshot(now);
    const col = op === 'event' ? 'event_writes' : op === 'push' ? 'push_sends' : 'history_reads';
    this.sql.exec(`UPDATE budget_day SET ${col} = ${col} + 1 WHERE day = ?`, snap.day);
  }

  /**
   * Record one op if under target; return false when shed.
   * Auth / login paths must never call this. Event appends use `record` instead —
   * live turns must not disappear when the meter is high.
   */
  allow(op: BudgetOp, now = Date.now()): boolean {
    const snap = this.snapshot(now);
    if (shouldShed(op, snap, this.limits)) return false;
    this.record(op, now);
    return true;
  }

  getLimits(): BudgetLimits {
    return this.limits;
  }
}

function envNumber(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function limitsFromEnv(env: {
  BUDGET_TARGET_RATIO?: string;
  BUDGET_MAX_EVENTS?: string;
  BUDGET_MAX_PUSH?: string;
  BUDGET_MAX_HISTORY?: string;
}): BudgetLimits {
  const ratio = envNumber(env.BUDGET_TARGET_RATIO, DEFAULT_BUDGET_LIMITS.targetRatio);
  return {
    targetRatio: Math.min(1, Math.max(0.05, ratio)),
    maxEventWritesPerDay: envNumber(env.BUDGET_MAX_EVENTS, DEFAULT_BUDGET_LIMITS.maxEventWritesPerDay),
    maxPushSendsPerDay: envNumber(env.BUDGET_MAX_PUSH, DEFAULT_BUDGET_LIMITS.maxPushSendsPerDay),
    maxHistoryReadsPerDay: envNumber(env.BUDGET_MAX_HISTORY, DEFAULT_BUDGET_LIMITS.maxHistoryReadsPerDay),
  };
}
