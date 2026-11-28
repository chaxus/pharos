import { describe, expect, it } from 'vitest';
import { guestMayClaim, hostRole, isGuest } from '../src/host-role.ts';

describe('host role', () => {
  it('defaults to primary', () => {
    expect(hostRole({})).toBe('primary');
    expect(isGuest({})).toBe(false);
  });

  it('guestMayClaim only allows low trust or caps', () => {
    const guest = { host: { role: 'guest' as const, caps: ['triage'] } };
    expect(guestMayClaim({ trust: 'low' }, guest)).toBe(true);
    expect(guestMayClaim({ tags: ['triage'] }, guest)).toBe(true);
    expect(guestMayClaim({ trust: 'normal' }, guest)).toBe(false);
    expect(guestMayClaim({ title: 'x' } as never, { host: { role: 'primary' } })).toBe(true);
  });
});
