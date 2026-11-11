/**
 * Derived views over the session feed.
 *
 * Everything here is computed from the feed and the decision map rather than stored beside
 * them. That is the whole point: the feed is replayed wholesale after a reconnect, and a
 * second copy of "what is pending" or "what is queued" would be the thing left holding a
 * question that has already been answered.
 *
 * Pure functions of their inputs, so they can be checked without a store or a socket.
 */
import type {
  ChoiceRequest,
  DeviceSummary,
  PermissionRequest,
  SessionEvent,
  SessionSummary,
  UsageRecord,
} from '@alixex/agents-protocol';

/** One entry in the session feed. `k` is a monotonic key for `For`. */
export interface FeedItem {
  k: number;
  ev: SessionEvent;
}

/** What the status bar above the composer is showing. */
export type WorkingMode = 'sent' | 'run' | 'perm' | 'choice' | 'offline' | null;

/**
 * Map a session row's status onto the composer status bar.
 *
 * `waiting` covers both tool approvals and fleet choice cards; prefer the choice
 * label when `pendingChoice` is set so the bar matches the card above the input.
 */
export function workingFromSession(status: string, pendingChoice?: ChoiceRequest | null): WorkingMode {
  if (status === 'running') return 'run';
  if (status === 'waiting') return pendingChoice ? 'choice' : 'perm';
  return null;
}

/** Token totals folded from every usage event in the open session. */
export interface SessionStats {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Cache reads over billed input; null until anything was billed at all. */
  cacheHit: number | null;
  models: string[];
}

export function emptyStats(): SessionStats {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheHit: null, models: [] };
}

/**
 * Add one turn's usage to the running totals.
 *
 * Cache reads count as billed input because that is how they are charged; the hit rate is
 * therefore reads over everything that was billed, which is the figure that explains a long
 * session's cost rather than flattering it.
 */
export function foldUsage(prev: SessionStats, records: readonly UsageRecord[]): SessionStats {
  const next = { ...prev, models: [...prev.models] };
  for (const record of records) {
    next.input += record.inputTokens;
    next.output += record.outputTokens;
    next.cacheRead += record.cacheReadTokens;
    next.cacheWrite += record.cacheCreationTokens;
    if (!next.models.includes(record.model)) next.models.push(record.model);
  }
  const billed = next.input + next.cacheRead + next.cacheWrite;
  next.cacheHit = billed > 0 ? next.cacheRead / billed : null;
  return next;
}

/** The approval the composer is currently standing in for, or null. */
export function pendingApprovalIn(
  items: readonly FeedItem[],
  decided: Record<string, boolean>,
): PermissionRequest | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const ev = items[i]?.ev;
    if (ev?.kind === 'permission' && decided[ev.req.requestId] === undefined) return ev.req;
  }
  return null;
}

/**
 * The choice card the composer is standing in for, or null.
 *
 * Tool approvals win the composer when both somehow appear.
 */
export function pendingChoiceIn(
  items: readonly FeedItem[],
  answered: Record<string, string>,
  decided: Record<string, boolean> = {},
): ChoiceRequest | null {
  if (pendingApprovalIn(items, decided)) return null;
  for (let i = items.length - 1; i >= 0; i--) {
    const ev = items[i]?.ev;
    if (ev?.kind === 'choice' && answered[ev.req.choiceId] === undefined) return ev.req;
  }
  return null;
}

/**
 * Messages sent but not yet taken up by the agent.
 *
 * A turn ends with a result, so user messages after the last one are still outstanding. While
 * a turn is running the first of them is the one being worked on, and only the rest are
 * queued; once nothing is running, all of them are.
 */
export function queuedIn(items: readonly FeedItem[], working: WorkingMode): string[] {
  let lastResult = -1;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i]?.ev.kind === 'result') {
      lastResult = i;
      break;
    }
  }
  const outstanding = items
    .slice(lastResult + 1)
    .filter((item) => item.ev.kind === 'user')
    .map((item) => (item.ev.kind === 'user' ? item.ev.text : ''));
  return working === null ? outstanding : outstanding.slice(1);
}

/** Why a waiting session is parked — drives the board inbox badge. */
export type NeedsYouKind = 'choice' | 'approval' | 'waiting';

export interface NeedsYouItem {
  deviceId: string;
  deviceName: string;
  session: SessionSummary;
  kind: NeedsYouKind;
}

/** Prefer a choice card label when the relay recorded one; else a tool approval. */
export function needsYouKind(s: SessionSummary): NeedsYouKind {
  if (s.pendingChoice) return 'choice';
  if (s.pending) return 'approval';
  return 'waiting';
}

/**
 * Leading letter/number of an option or recommendation (`B: wait` → `B`).
 * Same shape the device scores with `@alixex/agents-fleet`'s `choice()`.
 */
export function optionKey(s: string | undefined): string {
  const t = (s ?? '').trim();
  const m = t.match(/^([A-Za-z]|\d+(?:\s*[,，]\s*\d+)*)(?=$|[\s:：.)、,，])/);
  return m ? m[1]!.replace(/\s/g, '').replace(/，/g, ',').toUpperCase() : t.toLowerCase();
}

/** True when this option is the card's recommendation (letter match, not full string). */
export function isRecommendedOption(option: string, recommendation?: string): boolean {
  if (!recommendation) return false;
  return optionKey(option) === optionKey(recommendation);
}

/** Clear pending approval/choice on one session row (optimistic inbox dismiss). */
export function withSessionRunning(
  devices: readonly DeviceSummary[],
  deviceId: string,
  sessionId: string,
): DeviceSummary[] {
  return devices.map((d) => {
    if (d.id !== deviceId) return d;
    return {
      ...d,
      sessions: d.sessions.map((s) =>
        s.sessionId === sessionId ? { ...s, status: 'running' as const, pending: null, pendingChoice: null } : s,
      ),
    };
  });
}

/**
 * Cross-device inbox of sessions parked on you — noop's "answer when it asks"
 * surface, before a full fleet home exists.
 *
 * Newest first so the thing that just stopped is at the top of a phone screen.
 */
export function needsYouInbox(devices: readonly DeviceSummary[]): NeedsYouItem[] {
  const items: NeedsYouItem[] = [];
  for (const d of devices) {
    for (const s of d.sessions) {
      if (s.status !== 'waiting') continue;
      items.push({
        deviceId: d.id,
        deviceName: d.name,
        session: s,
        kind: needsYouKind(s),
      });
    }
  }
  return items.toSorted((a, b) => b.session.updatedAt - a.session.updatedAt);
}

/**
 * Quiet feed — results and decisions first (noop: "you hear about results and
 * decisions, nothing else"). Thinking and tool call details stay available when
 * the owner flips to full transcript.
 */
export function feedVisibleIn(items: readonly FeedItem[], quiet: boolean): FeedItem[] {
  if (!quiet) return [...items];
  return items.filter((item) => {
    const k = item.ev.kind;
    return k === 'user' || k === 'text' || k === 'permission' || k === 'choice' || k === 'status' || k === 'result';
  });
}

/** Online devices first, then by name — for the board's primary "New goal" CTA. */
export function primaryDevice(devices: readonly DeviceSummary[]): DeviceSummary | null {
  const online = devices.filter((d) => d.online);
  const pool = online.length ? online : [...devices];
  return pool.toSorted((a, b) => a.name.localeCompare(b.name))[0] ?? null;
}
