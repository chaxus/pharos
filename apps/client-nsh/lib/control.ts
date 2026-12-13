/**
 * Pharos main control-plane client & state derivation for nsh (Web / iOS / Android / Desktop).
 *
 * Wire shapes mirror packages/protocol/src/control.ts. Native hosts connect via nsh's
 * `websocket` module with `Authorization: Bearer <v1.session>` while web targets use
 * the browser's global `WebSocket` (authenticated by the HttpOnly cookie from /api/login).
 */
import { connect as connectWs, type WebSocketConnection } from 'websocket';
import type {
  ChoiceRequest,
  ControlConnection,
  DeviceSummary,
  NeedsYouItem,
  PermissionRequest,
  RelayToWebCtl,
  SessionEvent,
  SessionSummary,
  UsageRow,
} from './control-types';

export * from './control-types';

/** Normalize user-entered relay origin to `ws(s)://<host>/ws?role=web`. */
export function controlWsUrl(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, '');
  const base = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  if (base.protocol === 'https:') base.protocol = 'wss:';
  else if (base.protocol === 'http:') base.protocol = 'ws:';
  base.pathname = '/ws';
  base.search = '?role=web';
  return base.toString();
}

/** Normalize user-entered relay origin to `http(s)://<host>`. */
export function normalizeOrigin(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return trimmed.includes('://') ? trimmed : `https://${trimmed}`;
}

/**
 * Exchange the deployment access key for a signed v1 session token.
 * Browsers also receive the HttpOnly cookie from the same response.
 */
export async function loginForSession(origin: string, key: string): Promise<string> {
  const base = normalizeOrigin(origin);
  if (!base) throw new Error('Relay URL is required');
  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ key, token: true }),
  });
  if (res.status === 429) throw new Error('Too many login attempts — wait a few minutes');
  if (!res.ok) throw new Error(`Login failed (${res.status})`);
  const data = (await res.json().catch(() => null)) as { session?: string } | null;
  if (!data?.session) throw new Error('Relay did not return a session token');
  return data.session;
}

/** True when running inside a browser DOM rather than a native nsh runtime. */
function isBrowserRuntime(): boolean {
  return typeof (globalThis as { document?: unknown }).document !== 'undefined';
}

/**
 * Open a control-plane WebSocket to `/ws?role=web` with active ping/pong liveness detection.
 * Uses native `websocket.connect` with `Authorization: Bearer` on iOS/Android/Desktop,
 * and standard `WebSocket` (cookie-authenticated) on the web target.
 */
export function openControlSocket(opts: {
  origin: string;
  sessionToken: string;
  onMessage: (msg: RelayToWebCtl) => void;
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (err: string) => void;
}): ControlConnection {
  const url = controlWsUrl(opts.origin);
  const PING_INTERVAL_MS = 25_000;
  const PONG_TIMEOUT_MS = 10_000;

  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;

  const stopTimers = () => {
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (pongTimer !== null) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
  };

  const noteAlive = () => {
    if (pongTimer !== null) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
  };

  const startHeartbeat = (sendPing: () => void, forceClose: () => void) => {
    stopTimers();
    pingTimer = setInterval(() => {
      sendPing();
      if (pongTimer === null) {
        pongTimer = setTimeout(() => {
          stopTimers();
          forceClose();
        }, PONG_TIMEOUT_MS);
      }
    }, PING_INTERVAL_MS);
  };

  if (isBrowserRuntime() && typeof WebSocket !== 'undefined') {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => {
      startHeartbeat(
        () => {
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'ping' }));
        },
        () => ws.close(),
      );
      opts.onOpen?.();
    });
    ws.addEventListener('close', () => {
      stopTimers();
      opts.onClose?.();
    });
    ws.addEventListener('error', () => opts.onError?.('WebSocket connection error'));
    ws.addEventListener('message', (ev) => {
      noteAlive();
      const raw = (ev as { data?: unknown }).data;
      const text = typeof raw === 'string' ? raw : String(raw ?? '');
      const parsed = parseControlMessage(text);
      if (parsed) opts.onMessage(parsed);
    });
    return {
      send: (msg) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      },
      close: () => {
        stopTimers();
        ws.close();
      },
    };
  }

  let closed = false;
  const isClosed = () => closed;
  let conn: WebSocketConnection | null = null;
  const outbox: string[] = [];

  const teardownNative = () => {
    closed = true;
    stopTimers();
    const c = conn;
    conn = null;
    if (c) void c.close().catch(() => {});
  };

  void (async () => {
    try {
      const c = await connectWs(url, {
        headers: { Authorization: `Bearer ${opts.sessionToken}` },
      });
      if (isClosed()) {
        await c.close();
        return;
      }
      conn = c;
      startHeartbeat(
        () => {
          void c.write(JSON.stringify({ t: 'ping' })).catch(() => teardownNative());
        },
        () => {
          void c.close().catch(() => {});
        },
      );
      opts.onOpen?.();
      for (const queued of outbox.splice(0)) {
        await c.write(queued);
      }
      while (!isClosed()) {
        const chunk = await c.read();
        if (chunk === null) break;
        noteAlive();
        const text = typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk);
        const parsed = parseControlMessage(text);
        if (parsed) opts.onMessage(parsed);
      }
      stopTimers();
      if (!isClosed()) opts.onClose?.();
    } catch (e) {
      stopTimers();
      if (!isClosed()) {
        opts.onError?.(e instanceof Error ? e.message : String(e));
        opts.onClose?.();
      }
    }
  })();

  return {
    send: (msg) => {
      const wire = JSON.stringify(msg);
      if (conn) {
        void conn.write(wire).catch((e) => opts.onError?.(e instanceof Error ? e.message : String(e)));
      } else {
        outbox.push(wire);
      }
    },
    close: teardownNative,
  };
}

export function parseControlMessage(text: string): RelayToWebCtl | null {
  try {
    const parsed = JSON.parse(text) as { t?: unknown };
    if (!parsed || typeof parsed !== 'object' || typeof parsed.t !== 'string') return null;
    return parsed as RelayToWebCtl;
  } catch {
    return null;
  }
}

/** Merge a single `sess.update` into the device list without losing other sessions. */
export function mergeSessionUpdate(
  devices: readonly DeviceSummary[],
  deviceId: string,
  session: SessionSummary,
): DeviceSummary[] {
  return devices.map((d) => {
    if (d.id !== deviceId) return d;
    const rest = d.sessions.filter((s) => s.sessionId !== session.sessionId);
    const next = [session, ...rest].toSorted((a, b) => b.updatedAt - a.updatedAt);
    return { ...d, sessions: next };
  });
}

/** Collect every session waiting on the human across all devices (newest first). */
export function collectNeedsYou(devices: readonly DeviceSummary[]): NeedsYouItem[] {
  const items: NeedsYouItem[] = [];
  for (const device of devices) {
    for (const session of device.sessions) {
      if (session.status !== 'waiting') continue;
      if (session.pending) {
        items.push({
          kind: 'permission',
          deviceId: device.id,
          deviceName: device.name,
          session,
          permission: session.pending,
        });
      } else if (session.pendingChoice) {
        items.push({
          kind: 'choice',
          deviceId: device.id,
          deviceName: device.name,
          session,
          choice: session.pendingChoice,
        });
      }
    }
  }
  return items.toSorted((a, b) => b.session.updatedAt - a.session.updatedAt);
}

/** True when an option string matches the choice card's recommendation marker (e.g. `A`). */
export function isRecommendedOption(option: string, recommendation?: string): boolean {
  if (!recommendation) return false;
  const rec = recommendation.trim().toLowerCase();
  if (!rec) return false;
  const opt = option.trim().toLowerCase();
  if (opt === rec) return true;
  const prefix = opt.match(/^([a-z0-9]+)\s*[:.)-]/);
  return prefix ? prefix[1] === rec : opt.startsWith(rec);
}

/** Generate a fresh UUID-like session id for optimistic task dispatch. */
export function makeSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Generate a short unique request id for `dev.req` / `dev.res` correlation. */
export function makeReqId(): string {
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface UsageTotals {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
  sessions: number;
}

/** Fold token usage rows into grand totals (tokens only, never estimated money). */
export function sumUsageRows(rows: readonly UsageRow[]): UsageTotals {
  const totals: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, sessions: 0 };
  for (const r of rows) {
    totals.input += r.inputTokens;
    totals.output += r.outputTokens;
    totals.cacheRead += r.cacheReadTokens;
    totals.cacheCreation += r.cacheCreationTokens;
    totals.sessions += r.sessions;
  }
  return totals;
}

/** Format large token counts compactly (e.g. 12500 -> 12.5k, 1400000 -> 1.4M). */
export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

/**
 * Append one session event to the visible chat feed, coalescing consecutive
 * streaming `text` and `thinking` chunks into a single bubble and skipping
 * noisy non-error status / usage rows.
 */
export function appendSessionEvent(prev: readonly SessionEvent[], ev: SessionEvent): SessionEvent[] {
  if (ev.kind === 'status' && ev.status !== 'error' && ev.status !== 'interrupted') return [...prev];
  // Successful turn results duplicate the assistant text already shown above.
  if (ev.kind === 'result' && ev.ok) return [...prev];
  const last = prev[prev.length - 1];
  // Relay and CLI can both emit the user prompt within milliseconds of each other.
  if (ev.kind === 'user' && last?.kind === 'user' && last.text === ev.text && Math.abs(ev.ts - last.ts) < 5_000) {
    return [...prev];
  }
  if (ev.kind === 'tool' && last?.kind === 'tool' && ev.id && last.id === ev.id) {
    return [...prev];
  }
  if (ev.kind === 'toolResult' && last?.kind === 'toolResult' && ev.id && last.id === ev.id) {
    return [...prev];
  }
  if (ev.kind === 'text' && last?.kind === 'text') {
    // Some harnesses emit a full-paragraph summary after streaming deltas; skip exact duplicates.
    if (ev.text === last.text) return [...prev];
    return [...prev.slice(0, -1), { ...last, text: last.text + ev.text }];
  }
  if (ev.kind === 'thinking' && last?.kind === 'thinking') {
    if (ev.text === last.text) return [...prev];
    return [...prev.slice(0, -1), { ...last, text: last.text + ev.text }];
  }
  return [...prev, ev];
}

/** Extract the active pending tool approval from a session feed or summary. */
export function findPendingPermission(
  events: readonly SessionEvent[],
  decided: Record<string, boolean>,
  fallback?: PermissionRequest | null,
): PermissionRequest | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.kind === 'permission' && decided[ev.req.requestId] === undefined) return ev.req;
  }
  return fallback && decided[fallback.requestId] === undefined ? fallback : null;
}

/** Extract the active pending fleet choice card (permissions take precedence). */
export function findPendingChoice(
  events: readonly SessionEvent[],
  answered: Record<string, string>,
  decided: Record<string, boolean>,
  fallbackPerm?: PermissionRequest | null,
  fallbackChoice?: ChoiceRequest | null,
): ChoiceRequest | null {
  if (findPendingPermission(events, decided, fallbackPerm)) return null;
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.kind === 'choice' && answered[ev.req.choiceId] === undefined) return ev.req;
  }
  return fallbackChoice && answered[fallbackChoice.choiceId] === undefined ? fallbackChoice : null;
}

/** True for internal trace rows hidden in quiet chat mode (thinking & tool calls). */
export function isTraceEvent(ev: SessionEvent): boolean {
  return ev.kind === 'thinking' || ev.kind === 'tool' || ev.kind === 'toolResult';
}

/** Fold a replayed `sess.history` array through {@link appendSessionEvent}. */
export function foldSessionHistory(events: readonly SessionEvent[]): SessionEvent[] {
  let out: SessionEvent[] = [];
  for (const ev of events) out = appendSessionEvent(out, ev);
  return out;
}

/** Compact one-line summary for a session event in the feed. */
export function formatEventLine(ev: SessionEvent): string {
  switch (ev.kind) {
    case 'user':
      return `You: ${ev.text}`;
    case 'text':
      return ev.text;
    case 'thinking':
      return `Thinking: ${ev.text.slice(0, 140)}`;
    case 'tool':
      return `Tool [${ev.tool}] ${ev.summary}`.trim();
    case 'toolResult':
      return `${ev.ok ? 'Tool ok' : 'Tool error'}: ${ev.output.slice(0, 140)}`;
    case 'permission':
      return `Approval requested: ${ev.req.tool} — ${ev.req.summary}`;
    case 'decision':
      return ev.allow ? 'Approved tool call' : 'Denied tool call';
    case 'choice':
      return `Decision: ${ev.req.question}`;
    case 'choiceAnswer':
      return `Chosen: ${ev.answer}`;
    case 'status':
      return `Status: ${ev.status}${ev.detail ? ` — ${ev.detail}` : ''}`;
    case 'result':
      return `${ev.ok ? 'Done' : 'Failed'}${ev.summary ? `: ${ev.summary}` : ''}`;
    case 'plan':
      return `Plan updated (${ev.entries.length} steps)`;
    case 'usage':
      return 'Usage recorded';
    case 'e2e':
      return 'Encrypted event';
  }
}
