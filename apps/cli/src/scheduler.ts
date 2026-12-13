/**
 * Local recurring task scheduler (5-field cron + `every <N><m|h|d>` intervals).
 *
 * Persists schedules in `~/.config/agents/schedules.json` on the device and dispatches
 * due tasks through the exact same local host + `canUseTool` permission pipeline as
 * interactive phone tasks (never bypassing local permissions).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ScheduledTask } from '@alixex/agents-protocol';
import { CONFIG_DIR } from './cli.ts';

export const DEFAULT_SCHEDULES_PATH = join(CONFIG_DIR, 'schedules.json');

const INTERVAL_RE = /^every\s+(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days)$/i;

function matchCronField(expr: string, value: number, min: number, max: number): boolean {
  for (const rawPart of expr.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;
    const [rangePart, stepRaw] = part.split('/');
    const step = stepRaw !== undefined ? Number.parseInt(stepRaw, 10) : 1;
    if (!Number.isFinite(step) || step <= 0) return false;
    if (rangePart === '*') {
      if ((value - min) % step === 0) return true;
      continue;
    }
    const dash = rangePart!.indexOf('-');
    if (dash > 0) {
      const start = Number.parseInt(rangePart!.slice(0, dash), 10);
      const end = Number.parseInt(rangePart!.slice(dash + 1), 10);
      if (value >= start && value <= end && (value - start) % step === 0) return true;
    } else {
      const exact = Number.parseInt(rangePart!, 10);
      if (exact >= min && exact <= max && value === exact) return true;
    }
  }
  return false;
}

/** Validate either a 5-field cron expression or `every <N><m|h|d>`. */
export function validateScheduleExpr(expr: string): { ok: true } | { ok: false; reason: string } {
  const clean = expr.trim();
  if (!clean) return { ok: false, reason: 'Schedule expression is required' };
  const interval = clean.match(INTERVAL_RE);
  if (interval) {
    const n = Number.parseInt(interval[1]!, 10);
    if (!Number.isFinite(n) || n <= 0) return { ok: false, reason: 'Interval must be > 0' };
    return { ok: true };
  }
  const fields = clean.split(/\s+/);
  if (fields.length !== 5) {
    return { ok: false, reason: 'Use 5-field cron (e.g. "0 9 * * 1-5") or interval (e.g. "every 30m")' };
  }
  for (const f of fields) {
    if (!/^[\d*,/-]+$/.test(f)) return { ok: false, reason: `Invalid cron field "${f}"` };
  }
  return { ok: true };
}

/** True when a scheduled task should fire at `now` (given its `lastRunAt` ms timestamp). */
export function isScheduleDue(expr: string, now: Date, lastRunAt?: number): boolean {
  const clean = expr.trim();
  const interval = clean.match(INTERVAL_RE);
  if (interval) {
    const n = Number.parseInt(interval[1]!, 10);
    const unit = interval[2]!.toLowerCase();
    const mult = unit.startsWith('d') ? 86_400_000 : unit.startsWith('h') ? 3_600_000 : 60_000;
    const ms = n * mult;
    return !lastRunAt || now.getTime() - lastRunAt >= ms;
  }

  const fields = clean.split(/\s+/);
  if (fields.length !== 5) return false;
  // Never fire twice within the same wall-clock minute.
  if (lastRunAt && Math.floor(lastRunAt / 60_000) === Math.floor(now.getTime() / 60_000)) {
    return false;
  }
  return (
    matchCronField(fields[0]!, now.getMinutes(), 0, 59) &&
    matchCronField(fields[1]!, now.getHours(), 0, 23) &&
    matchCronField(fields[2]!, now.getDate(), 1, 31) &&
    matchCronField(fields[3]!, now.getMonth() + 1, 1, 12) &&
    matchCronField(fields[4]!, now.getDay(), 0, 6)
  );
}

export function loadSchedules(path: string = DEFAULT_SCHEDULES_PATH): ScheduledTask[] {
  if (!existsSync(path)) return [];
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    return Array.isArray(raw) ? (raw as ScheduledTask[]) : [];
  } catch {
    return [];
  }
}

export function saveSchedulesFile(tasks: ScheduledTask[], path: string = DEFAULT_SCHEDULES_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(tasks, null, 2) + '\n');
}

export function upsertSchedule(task: ScheduledTask, path: string = DEFAULT_SCHEDULES_PATH): ScheduledTask {
  const valid = validateScheduleExpr(task.schedule);
  if (!valid.ok) throw new Error(valid.reason);
  if (!task.name.trim()) throw new Error('Task name is required');
  if (!task.prompt.trim()) throw new Error('Task prompt is required');
  const list = loadSchedules(path);
  const id = task.id.trim() || `sched-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const clean: ScheduledTask = {
    ...task,
    id,
    name: task.name.trim(),
    schedule: task.schedule.trim(),
    prompt: task.prompt.trim(),
    cwd: task.cwd.trim() || '~',
    harness: task.harness.trim() || 'claude',
  };
  const idx = list.findIndex((t) => t.id === id);
  if (idx >= 0) list[idx] = { ...list[idx]!, ...clean };
  else list.push(clean);
  saveSchedulesFile(list, path);
  return clean;
}

export function deleteSchedule(id: string, path: string = DEFAULT_SCHEDULES_PATH): boolean {
  const list = loadSchedules(path);
  const next = list.filter((t) => t.id !== id);
  if (next.length === list.length) return false;
  saveSchedulesFile(next, path);
  return true;
}

export function startScheduler(opts: {
  dispatch: (task: ScheduledTask) => string | null;
  path?: string;
  intervalMs?: number;
}): { stop: () => void; runNow: (id: string) => string | null } {
  const filePath = opts.path ?? DEFAULT_SCHEDULES_PATH;
  const markAndDispatch = (task: ScheduledTask, list: ScheduledTask[], nowMs: number): string | null => {
    const sid = opts.dispatch(task);
    if (!sid) return null;
    task.lastRunAt = nowMs;
    saveSchedulesFile(list, filePath);
    return sid;
  };

  const tick = () => {
    const now = new Date();
    const list = loadSchedules(filePath);
    for (const task of list) {
      if (!task.enabled) continue;
      if (isScheduleDue(task.schedule, now, task.lastRunAt)) {
        markAndDispatch(task, list, now.getTime());
      }
    }
  };

  const handle = setInterval(tick, opts.intervalMs ?? 30_000);
  handle.unref?.();

  return {
    stop: () => clearInterval(handle),
    runNow: (id: string) => {
      const list = loadSchedules(filePath);
      const task = list.find((t) => t.id === id);
      if (!task) throw new Error(`Unknown schedule id: ${id}`);
      return markAndDispatch(task, list, Date.now());
    },
  };
}
