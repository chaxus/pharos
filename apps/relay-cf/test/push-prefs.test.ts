import { describe, it, expect } from 'vitest';
import { allowPushForPrefs, parsePushPrefs } from '../src/push.ts';

describe('allowPushForPrefs', () => {
  it('allows when prefs are absent', () => {
    expect(allowPushForPrefs('decision', null)).toBe(true);
  });

  it('respects disabled kinds', () => {
    const prefs = parsePushPrefs(
      JSON.stringify({ kinds: { decision: false, approval: true, result: false }, quietHours: null, tz: 'UTC' }),
    );
    expect(allowPushForPrefs('decision', prefs)).toBe(false);
    expect(allowPushForPrefs('approval', prefs)).toBe(true);
  });

  it('skips during quiet hours', () => {
    const prefs = parsePushPrefs(
      JSON.stringify({
        kinds: { decision: true, approval: true, result: false },
        quietHours: { start: '00:00', end: '23:59' },
        tz: 'UTC',
      }),
    );
    expect(allowPushForPrefs('approval', prefs, new Date('2026-11-11T12:00:00Z'))).toBe(false);
  });
});
