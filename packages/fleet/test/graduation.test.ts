import { describe, expect, it } from 'vitest';
import { graduationAccepted, nextLevel, shouldProposeGraduation } from '../src/graduation.ts';

describe('graduation', () => {
  it('nextLevel stops at autonomous', () => {
    expect(nextLevel('onboarding')).toBe('assisted');
    expect(nextLevel('assisted')).toBe('autonomous');
    expect(nextLevel('autonomous')).toBeNull();
  });

  it('requires samples + accuracy + owner accept', () => {
    expect(
      shouldProposeGraduation({
        current: 'onboarding',
        accuracy: 0.95,
        samples: 5,
        ownerAcceptRate: 0.9,
      }),
    ).toBeNull();
    const ok = shouldProposeGraduation({
      current: 'onboarding',
      accuracy: 0.95,
      samples: 12,
      ownerAcceptRate: 0.85,
    });
    expect(ok?.to).toBe('assisted');
    expect(ok?.recommendation).toBe('A');
  });

  it('graduationAccepted reads A/yes/level', () => {
    expect(graduationAccepted('A', 'assisted')).toBe(true);
    expect(graduationAccepted('yes', 'assisted')).toBe(true);
    expect(graduationAccepted('assisted', 'assisted')).toBe(true);
    expect(graduationAccepted('B', 'assisted')).toBe(false);
  });
});
