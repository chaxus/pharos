import { describe, expect, it } from 'vitest';
import { buildJudgePrompt, heuristicJudge, parseJudgeOutput } from '../src/judge-prompt.ts';

describe('parseJudgeOutput', () => {
  it('parses the VERDICT line', () => {
    const out = parseJudgeOutput('noise\nVERDICT decided ANSWER B REASON merge later\n');
    expect(out).toEqual({ verdict: 'decided', answer: 'B', reason: 'merge later' });
  });

  it('accepts a bare option', () => {
    expect(parseJudgeOutput('A\n')).toEqual({ verdict: 'decided', answer: 'A' });
  });
});

describe('heuristicJudge', () => {
  it('follows recommendation by default', () => {
    expect(
      heuristicJudge({
        id: 'D-0001',
        question: 'Ship?',
        options: ['A. Yes', 'B. No'],
        recommendation: 'A',
      }).answer,
    ).toBe('A');
  });

  it('prefers a lesson that names the card', () => {
    const out = heuristicJudge({
      id: 'D-0002',
      question: 'Ship?',
      options: ['A', 'B'],
      recommendation: 'A',
      lessons: ['- 2026-11-11 D-0002 Q「Ship?」: agent recommended「A」, owner chose **B**'],
    });
    expect(out.answer).toBe('B');
  });
});

describe('buildJudgePrompt', () => {
  it('names the card and options', () => {
    const p = buildJudgePrompt({
      id: 'D-9',
      question: 'Merge?',
      options: ['yes', 'no'],
      recommendation: 'A',
    });
    expect(p).toContain('D-9');
    expect(p).toContain('Merge?');
    expect(p).toContain('VERDICT');
  });
});
