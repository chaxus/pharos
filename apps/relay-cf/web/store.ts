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
import { matchChoiceInput } from './lib/choice-input.ts';
import {
  loadNotifyPrefs,
  notificationFor,
  ringIfHidden,
  saveNotifyPrefs,
  type NotifyPrefs,
} from './lib/notify-prefs.ts';
import { createLogsStore } from './logs-store.ts';
import { createFleetStore } from './fleet-store.ts';
import { createAuthStore } from './auth-store.ts';
import { createSlashMenu } from './slash-menu.ts';
import { applySessionEvent } from './feed-append.ts';
import {
  emptyStats,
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

const toast = (key: MsgKey): void => message?.info(t(key));
const RECONNECT_MAX_MS = 15_000;
const FEED_QUIET_KEY = 'agents-feed-quiet';

export type Store = ReturnType<typeof createStore>;

function loadFeedQuiet(): boolean {
  try {
    return localStorage.getItem(FEED_QUIET_KEY) !== '0';
  } catch {
    return true;
  }
}

export function createStore() {
  const [conn, setConn] = signal<boolean>(false);
  const [devices, setDevices] = signal<DeviceSummary[]>([]);
  const [sess, setSess] = signal<ActiveSess | null>(null);
  const [feed, setFeed] = signal<FeedItem[]>([]);
  const [decided, setDecided] = signal<Record<string, boolean>>({});
  const [answeredChoices, setAnsweredChoices] = signal<Record<string, string>>({});
  const [working, setWorking] = signal<WorkingMode>(null);
  const [taskFor, setTaskFor] = signal<DeviceSummary | null>(null);
  const [previewFor, setPreviewFor] = signal<DeviceSummary | null>(null);
  const [toolOutputs, setToolOutputs] = signal<Record<string, string>>({});
  const [pickedCwd, setPickedCwd] = signal<string>('');
  const [pickedProfile, setPickedProfile] = signal<string>('');
  const [pickedHarness, setPickedHarness] = signal<string>('');
  const [asGoal, setAsGoal] = signal<boolean>(true);
  const [plan, setPlan] = signal<PlanEntry[]>([]);
  const [stats, setStats] = signal<SessionStats>(emptyStats());
  const [settingsOpen, setSettingsOpen] = signal<boolean>(false);
  const [notifyPrefs, setNotifyPrefsState] = signal<NotifyPrefs>(loadNotifyPrefs());
  const [feedQuiet, setFeedQuietState] = signal<boolean>(loadFeedQuiet());
  let feedKey = 0;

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

  const logs = createLogsStore((msg) => send(msg));
  const fleet = createFleetStore((msg) => send(msg));
  const auth = createAuthStore({ loginKey: () => refs.loginKey.current, connect: () => connect() });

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

  function setNotifyPrefs(prefs: NotifyPrefs): void {
    setNotifyPrefsState(prefs);
    saveNotifyPrefs(prefs);
  }

  function setFeedQuiet(quiet: boolean): void {
    setFeedQuietState(quiet);
    try {
      localStorage.setItem(FEED_QUIET_KEY, quiet ? '1' : '0');
    } catch {
      /* ignore */
    }
  }

  async function requestNotifyPermission(): Promise<void> {
    if (typeof Notification === 'undefined') return toast('settings.notifyUnsupported');
    const perm = await Notification.requestPermission();
    toast(perm === 'granted' ? 'settings.notifyGranted' : 'settings.notifyDenied');
  }

  function maybeRing(kind: 'decision' | 'approval' | 'result', text: string): void {
    const titles = {
      decision: t('notify.titleDecision'),
      approval: t('notify.titleApproval'),
      result: t('notify.titleResult'),
    };
    const n = notificationFor({ kind, text }, notifyPrefs(), titles);
    if (n) ringIfHidden(n.title, n.body);
  }

  function handle(msg: RelayToWebCtl): void {
    switch (msg.t) {
      case 'snapshot': {
        setDevices(msg.devices);
        const cur = sess();
        if (cur) {
          const s = msg.devices.flatMap((d) => d.sessions).find((x) => x.sessionId === cur.sessionId);
          if (s) setWorking(workingFromSession(s.status, s.pendingChoice));
        }
        break;
      }
      case 'sess.update': {
        setDevices(
          devices().map((d) => {
            if (d.id !== msg.deviceId) return d;
            const rest = d.sessions.filter((s) => s.sessionId !== msg.session.sessionId);
            return { ...d, sessions: [msg.session, ...rest].toSorted((a, b) => b.updatedAt - a.updatedAt) };
          }),
        );
        if (sess()?.sessionId === msg.session.sessionId) {
          setWorking(workingFromSession(msg.session.status, msg.session.pendingChoice));
        }
        // Inbox ding when another session parks on the owner (board, not only open session).
        if (msg.session.status === 'waiting' && sess()?.sessionId !== msg.session.sessionId) {
          if (msg.session.pendingChoice) maybeRing('decision', msg.session.pendingChoice.question);
          else if (msg.session.pending) maybeRing('approval', msg.session.pending.summary);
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
          feedKey = 0;
          if (msg.truncated) {
            setFeed([{ k: feedKey++, ev: { kind: 'status', status: 'error', detail: t('feed.truncated'), ts: 0 } }]);
          }
          msg.events.forEach(appendEvent);
        }
        break;
      case 'dev.res':
        logs.settle(msg.reqId, msg.res);
        fleet.settle(msg.reqId, msg.res);
        break;
      case 'error':
        message?.error(msg.message);
        break;
      case 'pong':
        break;
    }
  }

  const pendingApproval = (): PermissionRequest | null => pendingApprovalIn(feed(), decided());
  const pendingChoice = (): ChoiceRequest | null => pendingChoiceIn(feed(), answeredChoices(), decided());
  const queued = (): string[] => queuedIn(feed(), working());

  const sessHarness = (): HarnessSummary | null => {
    const s = sess();
    if (!s) return null;
    const device = devices().find((d) => d.id === s.deviceId);
    const list = device?.harnesses ?? [];
    return list.find((h) => h.name === (s.harness || 'claude')) ?? null;
  };

  function appendEvent(ev: Parameters<typeof applySessionEvent>[1]): void {
    if (ev.kind === 'choice') maybeRing('decision', ev.req.question);
    else if (ev.kind === 'permission') maybeRing('approval', ev.req.summary);
    else if (ev.kind === 'result') maybeRing('result', ev.ok ? t('feed.done') : t('feed.resultFailed'));

    const { state, scroll } = applySessionEvent(
      {
        feed: feed(),
        feedKey,
        decided: decided(),
        answeredChoices: answeredChoices(),
        plan: plan(),
        stats: stats(),
        toolOutputs: toolOutputs(),
        working: working(),
      },
      ev,
      { toolNoOutput: t('feed.toolNoOutput'), toolFailed: t('feed.toolFailed') },
    );
    feedKey = state.feedKey;
    setFeed(state.feed);
    setDecided(state.decided);
    setAnsweredChoices(state.answeredChoices);
    setPlan(state.plan);
    setStats(state.stats);
    setToolOutputs(state.toolOutputs);
    setWorking(state.working);
    if (scroll) {
      queueMicrotask(() => {
        const el = refs.feed.current;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }
  }

  function openSession(s: ActiveSess): void {
    setSess(s);
    setFeed([]);
    setDecided({});
    setAnsweredChoices({});
    setPlan([]);
    setStats(emptyStats());
    setWorking(null);
    feedKey = 0;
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
    const alone = d.projects.length === 1 ? (d.projects[0] ?? '') : '';
    setPickedCwd(alone);
    setPickedProfile('');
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
    const cwd = (refs.taskCwd.current?.value ?? '').trim() || pickedCwd();
    const prompt = (refs.taskPrompt.current?.value ?? '').trim();
    const harness = pickedHarness().trim();
    if (!harness) return toast('task.needHarness');
    if (!cwd) return toast('task.needDir');
    if (!prompt) return toast('task.needPrompt');
    const sessionId = crypto.randomUUID();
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
    // Bare A / 1 → answer the open choice card (noop composer routing).
    const choice = pendingChoice();
    if (choice) {
      const matched = matchChoiceInput(text, choice.options);
      if (matched) {
        input.value = '';
        input.dispatchEvent(new Event('input'));
        setMenu([]);
        answerChoice(choice.choiceId, matched);
        return;
      }
    }
    send({ t: 'task.msg', deviceId: cur.deviceId, sessionId: cur.sessionId, prompt: text });
    input.value = '';
    input.dispatchEvent(new Event('input'));
    setMenu([]);
    setWorking('sent');
  }

  function sendSlash(cmd: string): void {
    const cur = sess();
    if (!cur) return;
    send({ t: 'task.msg', deviceId: cur.deviceId, sessionId: cur.sessionId, prompt: cmd });
    setWorking('sent');
  }

  const { menu, menuIdx, setMenu, refreshMenu, pickCommand, menuKeydown } = createSlashMenu(refs.msgInput, sendSlash);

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
    ...auth,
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
    settingsOpen,
    setSettingsOpen,
    notifyPrefs,
    setNotifyPrefs,
    feedQuiet,
    setFeedQuiet,
    requestNotifyPermission,
    fleet,
    refs,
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
    logs,
  };
}
