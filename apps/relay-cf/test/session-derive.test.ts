/**
 * The console's derived session views.
 *
 * These decide what the composer shows, so their failure mode is the expensive one: a pending
 * approval the panel never offers leaves a session parked until the device's 30-minute timeout
 * denies it, and nothing on screen says why. They are pure functions of the feed precisely so
 * that this can be checked without a browser.
 */
import { describe, it, expect } from 'vitest';
import type { SessionEvent } from '@alixex/agents-protocol';
import {
  emptyStats,
  foldUsage,
  pendingApprovalIn,
  pendingChoiceIn,
  queuedIn,
  workingFromSession,
  type FeedItem,
} from '../web/session-derive.ts';

let key = 0;
const feed = (...events: SessionEvent[]): FeedItem[] => events.map((ev) => ({ k: key++, ev }));

const permission = (requestId: string): SessionEvent => ({
  kind: 'permission',
  req: { requestId, tool: 'Bash', summary: 'rm -rf build' },
  ts: 0,
});
const choice = (choiceId: string): SessionEvent => ({
  kind: 'choice',
  req: {
    choiceId,
    question: 'Merge?',
    options: ['A: merge', 'B: wait'],
    recommendation: 'B',
  },
  ts: 0,
});
const user = (text: string): SessionEvent => ({ kind: 'user', text, ts: 0 });
const result = (): SessionEvent => ({ kind: 'result', ok: true, summary: '', ts: 0 });

describe('pendingApprovalIn', () => {
  it('finds the unanswered request', () => {
    expect(pendingApprovalIn(feed(permission('a')), {})).toMatchObject({ requestId: 'a' });
  });

  it('ignores one that was already decided', () => {
    expect(pendingApprovalIn(feed(permission('a')), { a: true })).toBeNull();
  });

  it('offers the newest when several are outstanding', () => {
    // Answering the oldest first would leave the agent parked on the one it is actually
    // blocked by, which reads on screen as the approval having done nothing.
    expect(pendingApprovalIn(feed(permission('a'), permission('b')), {})).toMatchObject({ requestId: 'b' });
  });

  it('reopens the panel when a later request follows a decided one', () => {
    expect(pendingApprovalIn(feed(permission('a'), permission('b')), { a: true })).toMatchObject({ requestId: 'b' });
  });
});

describe('pendingChoiceIn', () => {
  it('finds the unanswered choice', () => {
    expect(pendingChoiceIn(feed(choice('c1')), {})).toMatchObject({ choiceId: 'c1' });
  });

  it('ignores one that was already answered', () => {
    expect(pendingChoiceIn(feed(choice('c1')), { c1: 'A' })).toBeNull();
  });

  it('defers to an unanswered tool approval', () => {
    expect(pendingChoiceIn(feed(choice('c1'), permission('p1')), {}, {})).toBeNull();
  });

  it('returns the choice once the permission is decided', () => {
    expect(pendingChoiceIn(feed(choice('c1'), permission('p1')), {}, { p1: true })).toMatchObject({
      choiceId: 'c1',
    });
  });
});

describe('workingFromSession', () => {
  it('labels a waiting choice card as choice, not perm', () => {
    expect(workingFromSession('waiting', { choiceId: 'c1', question: '?', options: ['A'] })).toBe('choice');
  });

  it('labels a waiting tool approval as perm', () => {
    expect(workingFromSession('waiting', null)).toBe('perm');
  });

  it('maps running to run', () => {
    expect(workingFromSession('running')).toBe('run');
  });
});

describe('queuedIn', () => {
  it('counts nothing while the feed is idle and empty', () => {
    expect(queuedIn(feed(), null)).toEqual([]);
  });

  it('treats the first message of a running turn as in progress, not queued', () => {
    expect(queuedIn(feed(user('one'), user('two')), 'run')).toEqual(['two']);
  });

  it('queues everything outstanding once nothing is running', () => {
    expect(queuedIn(feed(user('one'), user('two')), null)).toEqual(['one', 'two']);
  });

  it('forgets messages the last result already covered', () => {
    // Without this, every message of a long session would still read as queued.
    expect(queuedIn(feed(user('old'), result(), user('new')), 'run')).toEqual([]);
  });
});

describe('foldUsage', () => {
  it('accumulates across turns and lists each model once', () => {
    let stats = foldUsage(emptyStats(), [
      {
        agent: 'claude',
        model: 'opus',
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
      },
    ]);
    stats = foldUsage(stats, [
      {
        agent: 'claude',
        model: 'opus',
        inputTokens: 50,
        outputTokens: 5,
        cacheReadTokens: 300,
        cacheCreationTokens: 0,
      },
    ]);
    expect(stats).toMatchObject({ input: 150, output: 15, cacheRead: 300, models: ['opus'] });
  });

  it('rates the cache against everything billed, not against input alone', () => {
    const stats = foldUsage(emptyStats(), [
      {
        agent: 'claude',
        model: 'opus',
        inputTokens: 100,
        outputTokens: 0,
        cacheReadTokens: 300,
        cacheCreationTokens: 0,
      },
    ]);
    // 300 read of 400 billed. Dividing by uncached input alone would report 300%.
    expect(stats.cacheHit).toBeCloseTo(0.75);
  });

  it('reports no rate at all before anything was billed', () => {
    // Zero would claim a measured miss; the strip must be able to say "unknown".
    expect(emptyStats().cacheHit).toBeNull();
  });
});
