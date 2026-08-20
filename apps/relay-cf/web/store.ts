/**
 * Application state and the actions that mutate it.
 *
 * Everything the views need lives here: reactive signals, DOM refs, the relay
 * connection, and the handful of actions that talk to the relay. Views stay
 * declarative and import nothing but this store.
 *
 * Created once inside `createRoot` (see app.ts) rather than at module scope,
 * so signals are owned by a reactive root and get disposed with it.
 */
import { signal, createRef } from 'ranui/builder';
import message from 'ranui/message';
import { t, type MsgKey } from './lib/i18n.ts';
import { matchCommands, type SlashCommand } from './lib/commands.ts';
import { createLogsStore } from './logs-store.ts';
import { createAuthStore } from './auth-store.ts';
import {
  emptyStats,
  foldUsage,
  pendingApprovalIn,
  queuedIn,
  type FeedItem,
  type SessionStats,
  type WorkingMode,
} from './session-derive.ts';
import type {
  DeviceSummary,
  HarnessSummary,
  PermissionRequest,
  PlanEntry,
  SessionEvent,
  RelayToWebCtl,
  WebToRelayCtl,
} from '@alixex/agents-protocol';

export type { FeedItem, SessionStats, WorkingMode };

export interface ActiveSess {
  sessionId: string;
  deviceId: string;
  cwd: string;
  title: string;
  /** Harness the task was dispatched to; absent means the device's built-in Claude host. */
  harness?: string;
}

/** One-line info toast. Module scope: it closes over nothing, so a per-store copy bought nothing. */
const toast = (key: MsgKey): void => message?.info(t(key));

const RECONNECT_MAX_MS = 15_000;
export type Store = ReturnType<typeof createStore>;

export function createStore() {
  // ── State ───────────────────────────────────────────────────────────
  const [conn, setConn] = signal<boolean>(false);
  const [devices, setDevices] = signal<DeviceSummary[]>([]);
  const [sess, setSess] = signal<ActiveSess | null>(null);
  const [feed, setFeed] = signal<FeedItem[]>([]);
  const [decided, setDecided] = signal<Record<string, boolean>>({});
  const [working, setWorking] = signal<WorkingMode>(null);
  const [taskFor, setTaskFor] = signal<DeviceSummary | null>(null);
  const [previewFor, setPreviewFor] = signal<DeviceSummary | null>(null);
  /** tool_use_id → output. Keyed by id so a result arriving late still lands in its call row. */
  const [toolOutputs, setToolOutputs] = signal<Record<string, string>>({});
  /** Slash-command completion: candidates plus the highlighted index. */
  const [menu, setMenu] = signal<SlashCommand[]>([]);
  const [menuIdx, setMenuIdx] = signal<number>(0);
  /** Directory chosen from the dropdown; a typed-in path takes precedence. */
  const [pickedCwd, setPickedCwd] = signal<string>('');
  /** Provider profile chosen for the next task; '' means the device's own default. */
  const [pickedProfile, setPickedProfile] = signal<string>('');
  /** Harness chosen for the next task; '' means the device's built-in Claude host. */
  const [pickedHarness, setPickedHarness] = signal<string>('');
  /** Latest plan the agent published for the open session; empty hides the strip. */
  const [plan, setPlan] = signal<PlanEntry[]>([]);
  /** Token totals for the open session, folded as usage events arrive. */
  const [stats, setStats] = signal<SessionStats>(emptyStats());
  let feedKey = 0;

  // ── DOM refs ────────────────────────────────────────────────────────
  // Handed to the views via `.ref(...)`. Beats querying by id: the element is
  // whatever that builder produced, so a renamed id can't silently break us.
  const refs = {
    loginKey: createRef<HTMLInputElement>(),
    feed: createRef<HTMLDivElement>(),
    msgInput: createRef<HTMLTextAreaElement>(),
    msgMic: createRef<HTMLButtonElement>(),
    taskCwd: createRef<HTMLInputElement>(),
    taskPrompt: createRef<HTMLTextAreaElement>(),
    taskMic: createRef<HTMLButtonElement>(),
    previewPort: createRef<HTMLInputElement>(),
    langSelect: createRef<HTMLElement>(),
  };

  // Logs and token stats own their own slice; `send` is threaded in so they share this socket.
  const logs = createLogsStore((msg) => send(msg));
  // Sign-in and pairing own theirs; they reach back only to open the socket once a session is real.
  const auth = createAuthStore({ loginKey: () => refs.loginKey.current, connect: () => connect() });

  // ── Relay connection ────────────────────────────────────────────────
  let ws: WebSocket | null = null;
  let backoff = 1000;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  function connect(): void {
    clearTimeout(reconnectTimer);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const sock = new WebSocket(`${proto}://${location.host}/ws?role=web`);
    ws = sock;
    sock.addEventListener('open', () => {
      backoff = 1000;
      setConn(true);
      // Reconnected: drop the offline hint and replay history to resync.
      const s = sess();
      if (s) {
        setWorking(null);
        send({ t: 'sess.load', sessionId: s.sessionId });
      }
    });
    sock.addEventListener('message', (e) => {
      try {
        handle(JSON.parse(e.data as string) as RelayToWebCtl);
      } catch {
        /* ignore non-JSON frames */
      }
    });
    sock.addEventListener('close', () => {
      setConn(false);
      if (sess()) setWorking('offline');
      reconnectTimer = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, RECONNECT_MAX_MS);
    });
  }

  // Mobile browsers kill the socket when the tab goes to the background;
  // reconnect the moment we're visible again instead of waiting out the backoff.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ws && ws.readyState !== WebSocket.OPEN && ws.readyState !== WebSocket.CONNECTING) {
      backoff = 1000;
      connect();
    }
  });

  function send(msg: WebToRelayCtl): void {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else {
      toast('conn.reconnecting');
      if (sess()) setWorking('offline');
    }
  }

  function handle(msg: RelayToWebCtl): void {
    switch (msg.t) {
      case 'snapshot': {
        setDevices(msg.devices);
        // Reconcile the status bar against the authoritative snapshot so a
        // dropped event can't leave it spinning forever.
        const cur = sess();
        if (cur) {
          const s = msg.devices.flatMap((d) => d.sessions).find((x) => x.sessionId === cur.sessionId);
          if (s) setWorking(s.status === 'running' ? 'run' : s.status === 'waiting' ? 'perm' : null);
        }
        break;
      }
      // One session moved. Merge by id — replace when present, insert when not — so this
      // also covers "a session just appeared" without waiting for the next full snapshot.
      case 'sess.update': {
        setDevices(
          devices().map((d) => {
            if (d.id !== msg.deviceId) return d;
            const rest = d.sessions.filter((s) => s.sessionId !== msg.session.sessionId);
            // Newest first, matching the order a snapshot arrives in.
            return { ...d, sessions: [msg.session, ...rest].toSorted((a, b) => b.updatedAt - a.updatedAt) };
          }),
        );
        if (sess()?.sessionId === msg.session.sessionId) {
          setWorking(msg.session.status === 'running' ? 'run' : msg.session.status === 'waiting' ? 'perm' : null);
        }
        break;
      }
      case 'sess.event':
        if (sess()?.sessionId === msg.sessionId) appendEvent(msg.event);
        break;
      case 'sess.history':
        if (sess()?.sessionId === msg.sessionId) {
          setFeed([]);
          setDecided({});
          setPlan([]);
          setStats(emptyStats());
          // Say so when history was clipped, otherwise it reads as lost messages.
          if (msg.truncated) {
            setFeed([{ k: feedKey++, ev: { kind: 'status', status: 'error', detail: t('feed.truncated'), ts: 0 } }]);
          }
          msg.events.forEach(appendEvent);
        }
        break;
      case 'dev.res':
        logs.settle(msg.reqId, msg.res);
        break;
      case 'error':
        message?.error(msg.message);
        break;
      case 'pong':
        break;
    }
  }

  /**
   * The approval the composer is currently standing in for, or null.
   *
   * Derived rather than stored: the feed already holds every request and every decision, and
   * a second copy would be the thing that goes stale when history replays after a reconnect.
   */
  const pendingApproval = (): PermissionRequest | null => pendingApprovalIn(feed(), decided());

  /**
   * Messages sent but not yet taken up by the agent.
   *
   * A turn ends with a result, so any user message after the last one is still waiting. This
   * is derived from the same feed everyone else reads, which is why a reconnect cannot leave
   * a phantom row queued forever.
   */
  const queued = (): string[] => queuedIn(feed(), working());

  /** Capabilities of the harness that ran the open session, or the built-in host's. */
  const sessHarness = (): HarnessSummary | null => {
    const s = sess();
    if (!s) return null;
    const device = devices().find((d) => d.id === s.deviceId);
    const list = device?.harnesses ?? [];
    return list.find((h) => h.name === (s.harness || 'claude')) ?? null;
  };

  function appendEvent(ev: SessionEvent): void {
    // Status bar follows the event stream.
    if (ev.kind === 'user' || ev.kind === 'tool') setWorking('run');
    else if (ev.kind === 'permission') setWorking('perm');
    else if (ev.kind === 'decision') setWorking('run');
    else if (ev.kind === 'result') setWorking(null);
    else if (ev.kind === 'status') setWorking(ev.status === 'running' ? 'run' : null);

    if (ev.kind === 'decision') {
      setDecided({ ...decided(), [ev.requestId]: ev.allow });
      return;
    }
    // A plan is a whole snapshot, so the strip shows the latest and the feed shows none:
    // a row per revision would bury the conversation under its own bookkeeping.
    if (ev.kind === 'plan') {
      setPlan(ev.entries);
      return;
    }
    if (ev.kind === 'usage') {
      setStats(foldUsage(stats(), ev.usage));
      return;
    }
    // Tool results don't get their own row; they fill the matching call's
    // disclosure area (see views/feed.ts).
    if (ev.kind === 'toolResult') {
      if (ev.id) {
        const text = ev.output.trim() || (ev.ok ? t('feed.toolNoOutput') : t('feed.toolFailed'));
        setToolOutputs({ ...toolOutputs(), [ev.id]: ev.ok ? text : `⚠ ${text}` });
      }
      return;
    }
    if (ev.kind === 'status' && ev.status !== 'error' && ev.status !== 'interrupted') return;

    // Consecutive reasoning merges into the row already on screen. The device sends it in
    // whatever pieces the harness produced, and a row per piece would turn one thought into
    // a wall of collapsed rows — the thing the collapsed row exists to prevent.
    const items = feed();
    const last = items[items.length - 1];
    if (ev.kind === 'thinking' && last?.ev.kind === 'thinking') {
      setFeed([...items.slice(0, -1), { k: last.k, ev: { ...last.ev, text: last.ev.text + ev.text } }]);
      return;
    }
    setFeed([...items, { k: feedKey++, ev }]);
    queueMicrotask(() => {
      const el = refs.feed.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  // ── Actions ─────────────────────────────────────────────────────────
  function openSession(s: ActiveSess): void {
    setSess(s);
    setFeed([]);
    setDecided({});
    setPlan([]);
    setStats(emptyStats());
    setWorking(null);
    send({ t: 'sess.load', sessionId: s.sessionId });
  }

  function closeSession(): void {
    setSess(null);
  }

  function stopSession(): void {
    const s = sess();
    if (s) send({ t: 'task.stop', deviceId: s.deviceId, sessionId: s.sessionId });
  }

  function openTask(d: DeviceSummary): void {
    setTaskFor(d);
    setPickedCwd('');
    // Never sticky: a profile usually costs money, and silently reusing the last
    // choice is how you find out a week later that everything ran on the wrong one.
    setPickedProfile('');
    setPickedHarness('');
    queueMicrotask(() => refs.taskPrompt.current?.focus());
  }

  function submitTask(): void {
    const dev = taskFor();
    if (!dev) return;
    // A typed path wins over the dropdown selection.
    const cwd = (refs.taskCwd.current?.value ?? '').trim() || pickedCwd();
    const prompt = (refs.taskPrompt.current?.value ?? '').trim();
    if (!cwd) return toast('task.needDir');
    if (!prompt) return toast('task.needPrompt');
    const sessionId = crypto.randomUUID();
    const profile = pickedProfile();
    const harness = pickedHarness();
    send({
      t: 'task.new',
      sessionId,
      deviceId: dev.id,
      cwd,
      prompt,
      ...(profile ? { profile } : {}),
      ...(harness ? { harness } : {}),
    });
    if (refs.taskPrompt.current) refs.taskPrompt.current.value = '';
    setTaskFor(null);
    openSession({ sessionId, deviceId: dev.id, cwd, title: prompt.slice(0, 80), ...(harness ? { harness } : {}) });
    setWorking('sent');
  }

  function sendMsg(): void {
    const cur = sess();
    const input = refs.msgInput.current;
    const text = (input?.value ?? '').trim();
    if (!text || !cur || !input) return;
    send({ t: 'task.msg', deviceId: cur.deviceId, sessionId: cur.sessionId, prompt: text });
    input.value = '';
    // Let autosize shrink the box back; clearing `value` alone does not notify it.
    input.dispatchEvent(new Event('input'));
    setMenu([]);
    setWorking('sent');
  }

  /** Fire a slash command as-is; add arguments in the composer if you need them. */
  function sendSlash(cmd: string): void {
    const cur = sess();
    if (!cur) return;
    send({ t: 'task.msg', deviceId: cur.deviceId, sessionId: cur.sessionId, prompt: cmd });
    setWorking('sent');
  }

  function decide(requestId: string, allow: boolean): void {
    const cur = sess();
    if (!cur) return;
    send({ t: 'perm.decision', deviceId: cur.deviceId, sessionId: cur.sessionId, requestId, allow });
    setDecided({ ...decided(), [requestId]: allow });
  }

  function openPreview(d: DeviceSummary): void {
    setPreviewFor(d);
  }

  function submitPreview(): void {
    const dev = previewFor();
    const port = Number(refs.previewPort.current?.value || '5173');
    if (!dev || !port) return toast('preview.badPort');
    window.open(`/p/${encodeURIComponent(dev.id)}/${port}/`, '_blank');
  }

  // ── Slash completion ────────────────────────────────────────────────
  /** Recompute candidates from the current input; collapses on its own when not a command. */
  function refreshMenu(): void {
    setMenu(matchCommands(refs.msgInput.current?.value ?? ''));
    setMenuIdx(0);
  }

  /** Commands without arguments fire immediately; the rest prefill the composer. */
  function pickCommand(c: SlashCommand): void {
    const input = refs.msgInput.current;
    setMenu([]);
    if (!input) return;
    if (c.takesArg) {
      input.value = `${c.name} `;
      input.focus();
    } else {
      input.value = '';
      input.dispatchEvent(new Event('input'));
      sendSlash(c.name);
    }
  }

  /** Arrow keys / Enter belong to the menu while it is open. Returns true if consumed. */
  function menuKeydown(e: KeyboardEvent): boolean {
    const list = menu();
    if (!list.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setMenuIdx((menuIdx() + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length);
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const picked = list[menuIdx()];
      if (picked) pickCommand(picked);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setMenu([]);
      return true;
    }
    return false;
  }

  const deviceName = (id: string): string => devices().find((d) => d.id === id)?.name ?? id;

  return {
    // sign-in, terms gate and device pairing
    ...auth,
    // state
    conn,
    devices,
    sess,
    feed,
    decided,
    working,
    taskFor,
    previewFor,
    toolOutputs,
    menu,
    menuIdx,
    setMenu,
    plan,
    stats,
    pendingApproval,
    queued,
    sessHarness,
    pickedHarness,
    setPickedHarness,
    setPickedCwd,
    pickedProfile,
    setPickedProfile,
    refs,
    // actions
    openSession,
    closeSession,
    stopSession,
    openTask,
    submitTask,
    sendMsg,
    sendSlash,
    decide,
    openPreview,
    setPreviewFor,
    setTaskFor,
    submitPreview,
    refreshMenu,
    pickCommand,
    menuKeydown,
    deviceName,
    // logs + token usage
    logs,
  };
}
