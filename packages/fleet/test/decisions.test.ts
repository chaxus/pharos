import { describe, expect, it } from 'vitest';
import { choice, learnFromOwnerAnswer, linkRefs, parseReply } from '../src/decisions.ts';

describe('choice', () => {
  it('extracts the leading option token', () => {
    expect(choice('B: merge now')).toBe('B');
    expect(choice('1,3')).toBe('1,3');
    expect(choice('  a) ship it')).toBe('A');
  });

  it('falls back to the lower-cased free text', () => {
    expect(choice('hold the release')).toBe('hold the release');
  });
});

describe('parseReply', () => {
  it('parses answers, ignores and overrides', () => {
    expect(parseReply('D-0012 A')).toEqual({
      kind: 'answer',
      id: 'D-0012',
      answer: 'A',
    });
    expect(parseReply('please D-0012 ignore')).toEqual({
      kind: 'ignore',
      id: 'D-0012',
    });
    expect(parseReply('D-0007 override: keep the draft')).toEqual({
      kind: 'override',
      id: 'D-0007',
      answer: 'keep the draft',
    });
    expect(parseReply('P-0003 1,3')).toEqual({
      kind: 'answer',
      id: 'P-0003',
      answer: '1,3',
    });
  });

  it('returns null when no card id is present', () => {
    expect(parseReply('just a chat message')).toBeNull();
  });
});

describe('learnFromOwnerAnswer', () => {
  it('records shadow agreement and a lesson on override', () => {
    const learned = learnFromOwnerAnswer({
      id: 'D-0001',
      agent: 'lead',
      question: 'Merge?',
      recommendation: 'A',
      shadowVerdict: 'decided',
      shadowAnswer: 'A',
      answer: 'B',
      today: '2026-11-09',
    });
    expect(learned.shadowAgree).toBe('no');
    expect(learned.overrodeRecommendation).toBe(true);
    expect(learned.lessonLine).toContain('D-0001');
    expect(learned.lessonLine).toContain('owner chose **B**');
  });
});

describe('linkRefs', () => {
  it('links owner/repo#n and bare #n when the repo is known', () => {
    const ctx = 'see https://github.com/acme/app/pull/12 for context';
    expect(linkRefs('acme/app#12', ctx)).toContain('[acme/app#12](https://github.com/acme/app/pull/12)');
    expect(linkRefs('please check #12', ctx)).toContain('[#12](https://github.com/acme/app/pull/12)');
  });
});
