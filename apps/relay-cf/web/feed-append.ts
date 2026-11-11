/**
 * Apply one session event to feed-related state. Extracted from the store so
 * the mutation rules stay testable and the store stays under the line-length ratchet.
 */
import type { PlanEntry, SessionEvent } from '@alixex/agents-protocol';
import type { FeedItem, SessionStats, WorkingMode } from './session-derive.ts';
import { foldUsage } from './session-derive.ts';

export type FeedAppendState = {
  feed: FeedItem[];
  feedKey: number;
  decided: Record<string, boolean>;
  answeredChoices: Record<string, string>;
  plan: PlanEntry[];
  stats: SessionStats;
  toolOutputs: Record<string, string>;
  working: WorkingMode;
};

export type FeedAppendResult = {
  state: FeedAppendState;
  /** Scroll the feed to the bottom when a visible row was added. */
  scroll: boolean;
};

export function applySessionEvent(
  prev: FeedAppendState,
  ev: SessionEvent,
  labels: { toolNoOutput: string; toolFailed: string },
): FeedAppendResult {
  let working = prev.working;
  if (ev.kind === 'user' || ev.kind === 'tool') working = 'run';
  else if (ev.kind === 'permission') working = 'perm';
  else if (ev.kind === 'choice') working = 'choice';
  else if (ev.kind === 'decision' || ev.kind === 'choiceAnswer') working = 'run';
  else if (ev.kind === 'result') working = null;
  else if (ev.kind === 'status') working = ev.status === 'running' ? 'run' : null;

  if (ev.kind === 'decision') {
    return {
      state: {
        ...prev,
        working,
        decided: { ...prev.decided, [ev.requestId]: ev.allow },
      },
      scroll: false,
    };
  }
  if (ev.kind === 'choiceAnswer') {
    return {
      state: {
        ...prev,
        working,
        answeredChoices: { ...prev.answeredChoices, [ev.choiceId]: ev.answer },
      },
      scroll: false,
    };
  }
  if (ev.kind === 'plan') {
    return { state: { ...prev, working, plan: ev.entries }, scroll: false };
  }
  if (ev.kind === 'usage') {
    return { state: { ...prev, working, stats: foldUsage(prev.stats, ev.usage) }, scroll: false };
  }
  if (ev.kind === 'toolResult') {
    if (!ev.id) return { state: { ...prev, working }, scroll: false };
    const text = ev.output.trim() || (ev.ok ? labels.toolNoOutput : labels.toolFailed);
    return {
      state: {
        ...prev,
        working,
        toolOutputs: { ...prev.toolOutputs, [ev.id]: ev.ok ? text : `⚠ ${text}` },
      },
      scroll: false,
    };
  }
  if (ev.kind === 'status' && ev.status !== 'error' && ev.status !== 'interrupted') {
    return { state: { ...prev, working }, scroll: false };
  }

  const items = prev.feed;
  const last = items[items.length - 1];
  if (ev.kind === 'thinking' && last?.ev.kind === 'thinking') {
    return {
      state: {
        ...prev,
        working,
        feed: [...items.slice(0, -1), { k: last.k, ev: { ...last.ev, text: last.ev.text + ev.text } }],
      },
      scroll: true,
    };
  }
  return {
    state: {
      ...prev,
      working,
      feed: [...items, { k: prev.feedKey, ev }],
      feedKey: prev.feedKey + 1,
    },
    scroll: true,
  };
}
