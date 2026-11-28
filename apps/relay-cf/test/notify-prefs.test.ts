import { describe, it, expect } from 'vitest';
import { DEFAULT_NOTIFY_PREFS, inQuiet, notificationFor, type NotifyPrefs } from '../web/lib/notify-prefs.ts';
import { matchChoiceInput } from '../web/lib/choice-input.ts';
import { dayPart } from '../web/lib/greeting.ts';

describe('inQuiet', () => {
  it('is false when quiet hours are off', () => {
    expect(inQuiet(null, 'UTC', new Date('2026-11-11T15:00:00Z'))).toBe(false);
  });

  it('covers a same-day window', () => {
    expect(inQuiet({ start: '09:00', end: '17:00' }, 'UTC', new Date('2026-11-11T12:00:00Z'))).toBe(true);
    expect(inQuiet({ start: '09:00', end: '17:00' }, 'UTC', new Date('2026-11-11T08:00:00Z'))).toBe(false);
  });

  it('covers a window that crosses midnight', () => {
    expect(inQuiet({ start: '22:00', end: '08:00' }, 'UTC', new Date('2026-11-11T23:00:00Z'))).toBe(true);
    expect(inQuiet({ start: '22:00', end: '08:00' }, 'UTC', new Date('2026-11-11T07:00:00Z'))).toBe(true);
    expect(inQuiet({ start: '22:00', end: '08:00' }, 'UTC', new Date('2026-11-11T12:00:00Z'))).toBe(false);
  });

  it('respects Asia/Shanghai vs UTC for the same instant', () => {
    // 2026-11-11T16:30:00Z = 00:30 next day in Shanghai → inside 22:00–08:00
    const when = new Date('2026-11-11T16:30:00Z');
    expect(inQuiet({ start: '22:00', end: '08:00' }, 'Asia/Shanghai', when)).toBe(true);
    expect(inQuiet({ start: '22:00', end: '08:00' }, 'UTC', when)).toBe(false);
  });
});

const titles = { decision: 'Needs your call', approval: 'Needs approval', result: 'Result' };
const freshPrefs = (): NotifyPrefs => ({
  ...DEFAULT_NOTIFY_PREFS,
  kinds: { ...DEFAULT_NOTIFY_PREFS.kinds },
});

describe('notificationFor', () => {
  it('skips a disabled kind', () => {
    const p = freshPrefs();
    p.kinds.result = false;
    expect(notificationFor({ kind: 'result', text: 'done' }, p, titles)).toBeNull();
  });

  it('stays quiet during quiet hours unless the decision is urgent', () => {
    const p = freshPrefs();
    p.quietHours = { start: '00:00', end: '23:59' };
    expect(
      notificationFor({ kind: 'decision', text: 'Merge?' }, p, titles, new Date('2026-11-11T12:00:00Z')),
    ).toBeNull();
    expect(
      notificationFor({ kind: 'decision', text: 'Merge?', urgent: true }, p, titles, new Date('2026-11-11T12:00:00Z')),
    ).toMatchObject({ title: 'Needs your call' });
  });

  it('truncates long bodies', () => {
    const body = 'x'.repeat(200);
    const n = notificationFor({ kind: 'decision', text: body }, freshPrefs(), titles);
    expect(n?.body.length).toBe(140);
  });
});

describe('matchChoiceInput', () => {
  const opts = ['A: merge now', 'B: wait for the fix', 'C: hold'];

  it('matches a bare letter', () => {
    expect(matchChoiceInput('A', opts)).toBe('A: merge now');
    expect(matchChoiceInput('b', opts)).toBe('B: wait for the fix');
  });

  it('does not treat free text as a pick', () => {
    expect(matchChoiceInput('A please wait', opts)).toBeNull();
  });

  it('matches a full option string', () => {
    expect(matchChoiceInput('C: hold', opts)).toBe('C: hold');
  });
});

describe('dayPart', () => {
  it('splits the day into four greetings', () => {
    expect(dayPart(new Date('2026-11-11T03:00:00'))).toBe('late');
    expect(dayPart(new Date('2026-11-11T09:00:00'))).toBe('morning');
    expect(dayPart(new Date('2026-11-11T15:00:00'))).toBe('afternoon');
    expect(dayPart(new Date('2026-11-11T20:00:00'))).toBe('evening');
  });
});
