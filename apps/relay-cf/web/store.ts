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
import { createLogsStore } from './logs-store.ts';
import { createAuthStore } from './auth-store.ts';
import { createSlashMenu } from './slash-menu.ts';
import {
  emptyStats,
  foldUsage,
  pendingApprovalIn,
  pendingChoiceIn,
  queuedIn,
  withSessionRunning,
  workingFromSession,
  type FeedItem,
  type SessionStats,
  type WorkingMode,
} from './session-derive.ts';
import type {
  ChoiceRequest,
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
  /** choiceId → answer text (or `ignore`) once the phone has responded. */
  const [answeredChoices, setAnsweredChoices] = signal<Record<string, string>>({});
  const [working, setWorking] = signal<WorkingMode>(null);
  const [taskFor, setTaskFor] = signal<DeviceSummary | null>(null);
  const [previewFor, setPreviewFor] = signal<DeviceSummary | null>(null);
  /** tool_use_id → output. Keyed by id so a result arriving late still lands in its call row. */
  const [toolOutputs, setToolOutputs] = signal<Record<string, string>>({});
  /** Directory chosen from the dropdown; a typed-in path takes precedence. */
  const [pickedCwd, setPickedCwd] = signal<string>('');
  /** Provider profile chosen for the next task; '' means the device's own default. */
  const [pickedProfile, setPickedProfile] = signal<string>('');
  /** Harness chosen for the next task; '' means the device's built-in Claude host. */
  const [pickedHarness, setPickedHarness] = signal<string>('');
  /** When true, device wraps the prompt as a fleet dispatcher goal (noop-style). */
  const [asGoal, setAsGoal] = signal<boolean>(true);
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

  // Logs and auth own their own slices; `send` is shared for the socket.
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
          if (s) setWorking(workingFromSession(s.status, s.pendingChoice));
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
          setWorking(workingFromSession(msg.session.status, msg.session.pendingChoice));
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
          setAnsweredChoices({});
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

  /** The fleet / gate choice card standing in for the composer, or null. */
  const pendingChoice = (): ChoiceRequest | null => pendingChoiceIn(feed(), answeredChoices(), decided());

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
    else if (ev.kind === 'choice') setWorking('choice');
    else if (ev.kind === 'decision' || ev.kind === 'choiceAnswer') setWorking('run');
    else if (ev.kind === 'result') setWorking(null);
    else if (ev.kind === 'status') setWorking(ev.status === 'running' ? 'run' : null);

    if (ev.kind === 'decision') {
      setDecided({ ...decided(), [ev.requestId]: ev.allow });
      return;
    }
    if (ev.kind === 'choiceAnswer') {
      setAnsweredChoices({ ...answeredChoices(), [ev.choiceId]: ev.answer });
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
    setAnsweredChoices({});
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
    // One advertised directory: lock it in and skip the picker. Paths usually
    // contain a username, so we never invent one when the list is empty or many.
    const alone = d.projects.length === 1 ? (d.projects[0] ?? '') : '';
    setPickedCwd(alone);
    // Never sticky: a profile usually costs money, and silently reusing the last
    // choice is how you find out a week later that everything ran on the wrong one.
    setPickedProfile('');
    // Never pre-select an agent — the owner must pick before dispatch.
    setPickedHarness('');
    setAsGoal(true);
    queueMicrotask(() => {
      if (refs.taskCwd.current) refs.taskCwd.current.value = '';
      refs.taskPrompt.current?.focus();
    });
  }

  function submitTask(): void {
    const dev = taskFor();
    if (!dev) return;
    // A typed path wins over the dropdown selection.
    const cwd = (refs.taskCwd.current?.value ?? '').trim() || pickedCwd();
    const prompt = (refs.taskPrompt.current?.value ?? '').trim();
    const harness = pickedHarness().trim();
    if (!harness) return toast('task.needHarness');
    if (!cwd) return toast('task.needDir');
    if (!prompt) return toast('task.needPrompt');
    const sessionId = crypto.randomUUID();
    // Profiles only apply to the built-in Claude host; ACP harnesses own their models.
    const profile = harness === 'claude' ? pickedProfile() : '';
    const goal = asGoal();
    send({
      t: 'task.new',
      sessionId,
      deviceId: dev.id,
      cwd,
      prompt,
      harness,
      ...(profile ? { profile } : {}),
      ...(goal ? { goal: true } : {}),
    });
    if (refs.taskPrompt.current) refs.taskPrompt.current.value = '';
    setTaskFor(null);
    openSession({ sessionId, deviceId: dev.id, cwd, title: prompt.slice(0, 80), harness });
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

  const { menu, menuIdx, setMenu, refreshMenu, pickCommand, menuKeydown } = createSlashMenu(refs.msgInput, sendSlash);

  /** Tool approval from the open session or the board inbox. */
  function decideFor(deviceId: string, sessionId: string, requestId: string, allow: boolean): void {
    send({ t: 'perm.decision', deviceId, sessionId, requestId, allow });
    if (sess()?.sessionId === sessionId) setDecided({ ...decided(), [requestId]: allow });
    setDevices(withSessionRunning(devices(), deviceId, sessionId));
  }

  function decide(requestId: string, allow: boolean): void {
    const cur = sess();
    if (!cur) return;
    decideFor(cur.deviceId, cur.sessionId, requestId, allow);
  }

  /** Choice answer from the open session or the board inbox. */
  function answerChoiceFor(deviceId: string, sessionId: string, choiceId: string, answer: string): void {
    send({ t: 'choice.answer', deviceId, sessionId, choiceId, answer });
    if (sess()?.sessionId === sessionId) setAnsweredChoices({ ...answeredChoices(), [choiceId]: answer });
    setDevices(withSessionRunning(devices(), deviceId, sessionId));
  }

  function answerChoice(choiceId: string, answer: string): void {
    const cur = sess();
    if (!cur) return;
    answerChoiceFor(cur.deviceId, cur.sessionId, choiceId, answer);
  }

  function ignoreChoiceFor(deviceId: string, sessionId: string, choiceId: string): void {
    send({ t: 'choice.ignore', deviceId, sessionId, choiceId });
    if (sess()?.sessionId === sessionId) setAnsweredChoices({ ...answeredChoices(), [choiceId]: 'ignore' });
    setDevices(withSessionRunning(devices(), deviceId, sessionId));
  }

  function ignoreChoice(choiceId: string): void {
    const cur = sess();
    if (!cur) return;
    ignoreChoiceFor(cur.deviceId, cur.sessionId, choiceId);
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
    pendingChoice,
    queued,
    sessHarness,
    pickedHarness,
    setPickedHarness,
    pickedCwd,
    setPickedCwd,
    pickedProfile,
    setPickedProfile,
    asGoal,
    setAsGoal,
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
    decideFor,
    answerChoice,
    answerChoiceFor,
    ignoreChoice,
    ignoreChoiceFor,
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
