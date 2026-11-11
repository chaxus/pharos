import { describe, expect, it } from 'vitest';
import { DEFAULT_BUDGET_LIMITS, shouldShed, targetFor, utcDay } from '../src/budget.ts';

describe('budget TARGET', () => {
  it('sheds push when over target fraction', () => {
    const limits = { ...DEFAULT_BUDGET_LIMITS, targetRatio: 0.5, maxPushSendsPerDay: 100 };
    const target = targetFor(limits, limits.maxPushSendsPerDay);
    expect(target).toBe(50);
    expect(shouldShed('push', { day: utcDay(), eventWrites: 0, pushSends: 50, historyReads: 0 }, limits)).toBe(true);
    expect(shouldShed('push', { day: utcDay(), eventWrites: 0, pushSends: 49, historyReads: 0 }, limits)).toBe(false);
  });

  it('does not shed events via shouldShed until the target is hit', () => {
    const limits = DEFAULT_BUDGET_LIMITS;
    expect(shouldShed('event', { day: '2026-11-11', eventWrites: 0, pushSends: 0, historyReads: 0 }, limits)).toBe(
      false,
    );
  });
});
