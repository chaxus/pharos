import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  deleteSchedule,
  isScheduleDue,
  loadSchedules,
  upsertSchedule,
  validateScheduleExpr,
} from '../src/scheduler.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('local recurring task scheduler', () => {
  it('validates and evaluates 5-field cron and interval expressions', () => {
    expect(validateScheduleExpr('0 9 * * 1-5').ok).toBe(true);
    expect(validateScheduleExpr('every 30m').ok).toBe(true);
    expect(validateScheduleExpr('bad expr').ok).toBe(false);

    const mon9am = new Date(2026, 11, 14, 9, 0, 10); // Mon Dec 14 2026 09:00
    expect(isScheduleDue('0 9 * * 1-5', mon9am)).toBe(true);
    // Does not double-fire in the same minute
    expect(isScheduleDue('0 9 * * 1-5', mon9am, mon9am.getTime() - 5_000)).toBe(false);
    // Does not fire at 09:01
    expect(isScheduleDue('0 9 * * 1-5', new Date(2026, 11, 14, 9, 1, 0))).toBe(false);

    // Interval shorthand
    expect(isScheduleDue('every 30m', mon9am, mon9am.getTime() - 10 * 60_000)).toBe(false);
    expect(isScheduleDue('every 30m', mon9am, mon9am.getTime() - 31 * 60_000)).toBe(true);
  });

  it('persists, updates, and deletes scheduled tasks in schedules.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pharos-sched-'));
    dirs.push(dir);
    const file = join(dir, 'schedules.json');

    const saved = upsertSchedule(
      {
        id: '',
        name: 'Morning Triage',
        schedule: '0 9 * * 1-5',
        prompt: 'Check Slack #prod-alerts and Meegle blockers',
        cwd: '~/projects/app',
        harness: 'claude',
        worktree: true,
        enabled: true,
      },
      file,
    );
    expect(saved.id).toMatch(/^sched-/);
    expect(loadSchedules(file)).toHaveLength(1);

    upsertSchedule({ ...saved, enabled: false }, file);
    expect(loadSchedules(file)[0]?.enabled).toBe(false);

    expect(deleteSchedule(saved.id, file)).toBe(true);
    expect(loadSchedules(file)).toEqual([]);
  });
});
