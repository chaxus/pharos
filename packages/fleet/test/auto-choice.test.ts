import { describe, expect, it } from 'vitest';
import { classifyChoice, maybeAutoAnswer } from '../src/auto-choice.ts';
import type { FleetConfig } from '../src/types.ts';

const onboarding: FleetConfig = { autonomy: { level: 'onboarding' }, judge: { enabled: true } };
const assisted: FleetConfig = { autonomy: { level: 'assisted' }, judge: { enabled: true } };
const autonomous: FleetConfig = { autonomy: { level: 'autonomous' }, judge: { enabled: true } };

describe('classifyChoice', () => {
  it('treats a gated Bash summary as a gate card', () => {
    expect(classifyChoice({ question: 'Allow?', summary: 'gh pr merge 1 --squash' })).toBe('gate');
  });

  it('treats everything else as business', () => {
    expect(classifyChoice({ question: 'Which next?', recommendation: '1' })).toBe('business');
  });
});

describe('maybeAutoAnswer', () => {
  it('never auto-answers gate cards', () => {
    expect(
      maybeAutoAnswer(autonomous, {
        question: 'Allow this irreversible step?',
        summary: 'gh pr merge 1 --squash',
        recommendation: 'B',
      }),
    ).toBeNull();
  });

  it('waits during onboarding', () => {
    expect(maybeAutoAnswer(onboarding, { question: 'Pick', recommendation: 'A' })).toBeNull();
  });

  it('follows the recommendation once assisted', () => {
    expect(maybeAutoAnswer(assisted, { question: 'Pick', recommendation: 'A: ship it' })).toBe('A: ship it');
  });

  it('respects a disabled judge', () => {
    expect(
      maybeAutoAnswer({ ...assisted, judge: { enabled: false } }, { question: 'Pick', recommendation: 'A' }),
    ).toBeNull();
  });
});
