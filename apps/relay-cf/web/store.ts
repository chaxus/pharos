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
import type { DeviceSummary, SessionEvent, RelayToWebCtl, WebToRelayCtl } from '@alixex/agents-protocol';

/** The session currently open in the session layer. */
export interface ActiveSess {
  sessionId: string;
  deviceId: string;
  cwd: string;
  title: string;
}

/** One entry in the session feed. `k` is a monotonic key for `For`. */
export interface FeedItem {
  k: number;
  ev: SessionEvent;
}

/** What the status bar above the composer is showing. */
export type WorkingMode = 'sent' | 'run' | 'perm' | 'offline' | null;

const RECONNECT_MAX_MS = 15_000;
/**
 * Bumped in the key, not migrated in place, if the copy ever changes in a way that matters —
 * a stale "yes I agreed" from a different, older notice is not consent to this one.
 */
const TOS_KEY = 'agents:tos-accepted-v1';

export type Store = ReturnType<typeof createStore>;

export function createStore() {
  // ── State ───────────────────────────────────────────────────────────
  const [authed, setAuthed] = signal<boolean>(false);
  /** null = don't know yet / not offered on this deployment. Set by loadConfig() below. */
  const [githubAuthUrl, setGithubAuthUrl] = signal<string | null>(null);
  const [googleAuthUrl, setGoogleAuthUrl] = signal<string | null>(null);
  /**
   * Read once at store creation, not on every render: localStorage is synchronous but still
   * an I/O call, and this only ever needs to change via acceptTos() below.
   */
  const [tosAccepted, setTosAccepted] = signal<boolean>(
    typeof localStorage !== 'undefined' && localStorage.getItem(TOS_KEY) === '1',
  );

  /**
   * True for the whole life of this page load: there is no client-side router here, `/link`
   * is a distinct page load (see index.ts, which serves it the same app.html as `/app`), so
   * the path can't change out from under a mounted store — reading it once is enough.
   */
  const isLinkRoute = typeof location !== 'undefined' && location.pathname === '/link';
  const [linkCode] = signal<string>(
    typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('code') ?? '') : '',
  );
  const [pairingStatus, setPairingStatus] = signal<
    'idle' | 'loading' | 'ready' | 'deciding' | 'approved' | 'denied' | 'error'
  >('idle');
  const [pairingInfo, setPairingInfo] = signal<{ deviceName: string; originIp: string | null } | null>(null);
  const [pairingError, setPairingError] = signal<string>('');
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

  const toast = (key: MsgKey): void => message?.info(t(key));

  // Logs and token stats own their own slice; `send` is threaded in so they share this socket.
  const logs = createLogsStore((msg) => send(msg));

  // ── Relay connection ────────────────────────────────────────────────
  let ws: WebSocket | null = null;
  let backoff = 1000;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  function connect(): void {
    clearTimeout(reconnectTimer);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const sock = new WebSocket(`${proto}://${location.host}/ws?role=web`);
    ws = sock;
    sock.onopen = () => {
      backoff = 1000;
      setConn(true);
      // Reconnected: drop the offline hint and replay history to resync.
      const s = sess();
      if (s) {
        setWorking(null);
        send({ t: 'sess.load', sessionId: s.sessionId });
      }
    };
    sock.onmessage = (e) => {
      try {
        handle(JSON.parse(e.data as string) as RelayToWebCtl);
      } catch {
        /* ignore non-JSON frames */
      }
    };
    sock.onclose = () => {
      setConn(false);
      if (sess()) setWorking('offline');
      reconnectTimer = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, RECONNECT_MAX_MS);
    };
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
            return { ...d, sessions: [msg.session, ...rest].sort((a, b) => b.updatedAt - a.updatedAt) };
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
    setFeed([...feed(), { k: feedKey++, ev }]);
    queueMicrotask(() => {
      const el = refs.feed.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  // ── Actions ─────────────────────────────────────────────────────────
  /** Which OAuth buttons this deployment offers — unauthenticated, so it's safe before login. */
  async function loadConfig(): Promise<void> {
    const r = await fetch('/api/config');
    if (!r.ok) return;
    const body = (await r.json()) as { githubAuthUrl: string | null; googleAuthUrl: string | null };
    setGithubAuthUrl(body.githubAuthUrl);
    setGoogleAuthUrl(body.googleAuthUrl);
  }

  /**
   * Full-page navigation, not a fetch: /start ends in a 302 chain to the provider and back.
   * One function for both buttons — they differ only in which base URL and provider they pass,
   * and the identity service is the same one either way.
   */
  function loginWithProvider(provider: 'github' | 'google', base: string | null): void {
    if (!base) return;
    const returnTo = `${location.origin}/app`;
    location.href = `${base}/start?provider=${provider}&return_to=${encodeURIComponent(returnTo)}`;
  }

  async function login(): Promise<void> {
    const key = refs.loginKey.current?.value ?? '';
    const r = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    if (r.status === 204) {
      setAuthed(true);
      connect();
    } else {
      message?.error(t('login.wrongKey'));
    }
  }

  /** Probe the session cookie on boot; falls through to the login gate. */
  async function restoreSession(): Promise<void> {
    const r = await fetch('/api/me');
    if (r.status === 204) {
      setAuthed(true);
      // The link route shows one card and a decision, not the board — it never opens a
      // WebSocket, which is otherwise what `connect()` is for on every other authed page.
      if (isLinkRoute) void loadPairing();
      else connect();
    }
  }

  /** What the approval screen shows, for the code in the URL. Requires a session — see /link routing in index.ts. */
  async function loadPairing(): Promise<void> {
    const code = linkCode();
    if (!code) {
      setPairingStatus('error');
      setPairingError(t('link.notFound'));
      return;
    }
    setPairingStatus('loading');
    const r = await fetch(`/api/pairing?code=${encodeURIComponent(code)}`);
    if (r.status === 200) {
      setPairingInfo((await r.json()) as { deviceName: string; originIp: string | null });
      setPairingStatus('ready');
    } else if (r.status === 429) {
      setPairingStatus('error');
      setPairingError(t('link.tooMany'));
    } else {
      // 404 (expired/unknown/already used) and anything else land here — same message,
      // because none of those distinctions change what the person looking at this page
      // should do next, which is nothing: there's no retry that fixes an expired code.
      setPairingStatus('error');
      setPairingError(t('link.notFound'));
    }
  }

  async function decideLinkPairing(approve: boolean): Promise<void> {
    setPairingStatus('deciding');
    const r = await fetch('/api/pairing/decide', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: linkCode(), approve }),
    });
    if (r.status === 200) setPairingStatus(approve ? 'approved' : 'denied');
    else {
      setPairingStatus('error');
      setPairingError(t('link.error'));
    }
  }

  function openSession(s: ActiveSess): void {
    setSess(s);
    setFeed([]);
    setDecided({});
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
    send({ t: 'task.new', sessionId, deviceId: dev.id, cwd, prompt, ...(profile ? { profile } : {}) });
    if (refs.taskPrompt.current) refs.taskPrompt.current.value = '';
    setTaskFor(null);
    openSession({ sessionId, deviceId: dev.id, cwd, title: prompt.slice(0, 80) });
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

  /** The only action this gate needs — persisted, so it doesn't ask again on the next visit. */
  function acceptTos(): void {
    setTosAccepted(true);
    localStorage.setItem(TOS_KEY, '1');
  }

  return {
    // state
    authed,
    tosAccepted,
    githubAuthUrl,
    googleAuthUrl,
    isLinkRoute,
    pairingStatus,
    pairingInfo,
    pairingError,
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
    setPickedCwd,
    pickedProfile,
    setPickedProfile,
    refs,
    // actions
    login,
    loginWithProvider,
    loadConfig,
    restoreSession,
    acceptTos,
    decideLinkPairing,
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
