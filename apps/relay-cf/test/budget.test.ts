import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BUDGET_LIMITS,
  FREE,
  TARGET,
  shouldShed,
  targetFor,
  utcDay,
} from '../src/budget.ts';

describe('budget TARGET', () => {
  it('keeps TARGET at one fifth of FREE (noop discipline)', () => {
    expect(TARGET.requests).toBe(FREE.requests / 5);
    expect(TARGET.rowsWritten).toBe(FREE.rowsWritten / 5);
    expect(DEFAULT_BUDGET_LIMITS.targetRatio).toBe(0.2);
    expect(DEFAULT_BUDGET_LIMITS.maxEventWritesPerDay).toBe(TARGET.rowsWritten);
  });

  it('sheds push when over target fraction', () => {
    const limits = { ...DEFAULT_BUDGET_LIMITS, targetRatio: 0.2, maxPushSendsPerDay: 100 };
    const target = targetFor(limits, limits.maxPushSendsPerDay);
    expect(target).toBe(20);
    expect(shouldShed('push', { day: utcDay(), eventWrites: 0, pushSends: 20, historyReads: 0 }, limits)).toBe(true);
    expect(shouldShed('push', { day: utcDay(), eventWrites: 0, pushSends: 19, historyReads: 0 }, limits)).toBe(false);
  });

  it('does not shed events via shouldShed until the target is hit', () => {
    const limits = DEFAULT_BUDGET_LIMITS;
    expect(shouldShed('event', { day: '2026-11-11', eventWrites: 0, pushSends: 0, historyReads: 0 }, limits)).toBe(
      false,
    );
  });

  it('a quiet three-machine day stays under TARGET event writes', () => {
    // 3 devices × 24h × 60 ticks × ~2 status/heartbeat-ish writes ≈ well under 20k.
    const ticks = 3 * 24 * 60;
    const writesPerTick = 2;
    expect(ticks * writesPerTick).toBeLessThan(TARGET.rowsWritten);
  });
});
