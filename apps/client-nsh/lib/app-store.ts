/**
 * Central state & relay controller for the Pharos nsh client.
 *
 * Extracted from App.tsx so layout components stay purely declarative and
 * connection / reconnect / dev.req / deep-link logic lives in one testable module.
 */
import { signal, Storage, UrlScheme } from 'nsh';
import type { MainPane } from '../components/Sidebar';
import {
  appendSessionEvent,
  collectNeedsYou,
  findPendingChoice,
  findPendingPermission,
  foldSessionHistory,
  loginForSession,
  makeReqId,
  makeSessionId,
  mergeSessionUpdate,
  openControlSocket,
  type ControlConnection,
  type DeviceRequest,
  type DeviceResponse,
  type DeviceSummary,
  type DispatchPayload,
  type RelayToWebCtl,
  type SessionEvent,
  type SessionSummary,
} from './control';
import { openSessionEvent, sealPrompt } from '../../../packages/protocol/src/e2e';
import { parseDeepLink } from './deeplink';
import { setLocale, toggleLocale } from './i18n';
import {
  browserLocation,
  defaultRelayOrigin,
  extractMagicLink,
  fetchMeInfo,
  fetchRelayConfig,
  redeemMagicCode,
  type RelayAuthConfig,
} from './relay-api';

const STORAGE_ORIGIN_KEY = 'pharos.relay.origin';
const STORAGE_SESSION_KEY = 'pharos.relay.session';
const STORAGE_LOCALE_KEY = 'pharos.locale';
const STORAGE_E2E_KEY = 'pharos.e2e.key';
const RECONNECT_MAX_MS = 15_000;

export function createAppStore() {
  let bootUrl: string | null = null;
  try {
    bootUrl = UrlScheme.url();
  } catch {
    /* UrlScheme unavailable in headless test environments */
  }
  const initialLoc = browserLocation(bootUrl);
  const isSameOriginWeb = Boolean(
    initialLoc?.origin &&
    /^https?:\/\//.test(initialLoc.origin) &&
    !((initialLoc.hostname === '127.0.0.1' || initialLoc.hostname === 'localhost') && initialLoc.port === '8790'),
  );
  const origin = signal(defaultRelayOrigin(initialLoc));
  const booting = signal(initialLoc !== null);
  const accessKey = signal('');
  const e2eKey = signal('');
  const sessionToken = signal('');
  const userId = signal('owner');
  const isOwner = signal(true);
  const authConfig = signal<RelayAuthConfig>({ githubAuthUrl: null, googleAuthUrl: null });
  const connState = signal<'disconnected' | 'connecting' | 'connected' | 'error'>('disconnected');
  const statusError = signal('');
  const devices = signal<DeviceSummary[]>([]);
  const activePane = signal<MainPane>('chat');
  const viewportWidth = signal(1024);
  const drawerOpen = signal(false);
  const filesOpen = signal(false);
  const workspaceFiles = signal<string[]>([]);
  const pendingMention = signal('');

  const activeRef = signal<{ deviceId: string; sessionId: string } | null>(null);
  const feed = signal<SessionEvent[]>([]);
  const decidedPerms = signal<Record<string, boolean>>({});
  const answeredChoices = signal<Record<string, string>>({});

  let conn: ControlConnection | null = null;
  let activeCreds: { origin: string; session: string } | null = null;
  let backoffMs = 1_000;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const pendingDevReqs = new Map<string, { resolve: (res: DeviceResponse) => void; reject: (err: Error) => void }>();

  const isCompact = () => viewportWidth() < 768;

  const activeDevice = (): DeviceSummary | null => {
    const ref = activeRef();
    if (!ref) return null;
    return devices().find((d) => d.id === ref.deviceId) ?? null;
  };

  const activeSession = (): SessionSummary | null => {
    const ref = activeRef();
    const dev = activeDevice();
    if (!ref || !dev) return null;
    return dev.sessions.find((s) => s.sessionId === ref.sessionId) ?? null;
  };

  const pendingPermission = () => findPendingPermission(feed(), decidedPerms(), activeSession()?.pending);
  const pendingChoice = () =>
    findPendingChoice(
      feed(),
      answeredChoices(),
      decidedPerms(),
      activeSession()?.pending,
      activeSession()?.pendingChoice,
    );
  const needsYou = () => collectNeedsYou(devices());

  const requestDevice = (deviceId: string, req: DeviceRequest): Promise<DeviceResponse> => {
    if (!conn) return Promise.reject(new Error('Not connected to relay'));
    const reqId = makeReqId();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pendingDevReqs.delete(reqId)) reject(new Error('Device request timed out'));
      }, 20_000);
      pendingDevReqs.set(reqId, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      conn!.send({ t: 'dev.req', deviceId, reqId, req });
    });
  };

  const handleMessage = (msg: RelayToWebCtl) => {
    switch (msg.t) {
      case 'snapshot':
        devices.set(msg.devices);
        return;
      case 'sess.update':
        devices.update((list) => mergeSessionUpdate(list, msg.deviceId, msg.session));
        return;
      case 'sess.history':
        if (activeRef()?.sessionId === msg.sessionId) {
          const secret = e2eKey().trim();
          const hasE2e = msg.events.some((e) => e.kind === 'e2e');
          if (!hasE2e) {
            feed.set(foldSessionHistory(msg.events));
          } else {
            const sid = msg.sessionId;
            void (async () => {
              const opened = await Promise.all(msg.events.map((e) => openSessionEvent(secret, e)));
              if (activeRef()?.sessionId === sid) feed.set(foldSessionHistory(opened));
            })();
          }
        }
        return;
      case 'sess.event':
        if (activeRef()?.sessionId === msg.sessionId) {
          const applyEv = (ev: SessionEvent) => {
            if (activeRef()?.sessionId !== msg.sessionId) return;
            statusError.set('');
            feed.update((rows) => appendSessionEvent(rows, ev));
            if (ev.kind === 'decision') decidedPerms.update((m) => ({ ...m, [ev.requestId]: ev.allow }));
            if (ev.kind === 'choiceAnswer') answeredChoices.update((m) => ({ ...m, [ev.choiceId]: ev.answer }));
          };
          if (msg.event.kind === 'e2e') {
            void (async () => applyEv(await openSessionEvent(e2eKey().trim(), msg.event)))();
          } else {
            applyEv(msg.event);
          }
        }
        return;
      case 'dev.res': {
        const entry = pendingDevReqs.get(msg.reqId);
        if (entry) {
          pendingDevReqs.delete(msg.reqId);
          entry.resolve(msg.res);
        }
        return;
      }
      case 'error':
        statusError.set(msg.message);
        return;
      case 'pong':
        return;
    }
  };

  const clearReconnect = () => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const scheduleReconnect = () => {
    if (!activeCreds || reconnectTimer !== null) return;
    const delay = backoffMs;
    backoffMs = Math.min(backoffMs * 2, RECONNECT_MAX_MS);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (activeCreds) connectWithSession(activeCreds.origin, activeCreds.session);
    }, delay);
  };

  const connectWithSession = (relayOrigin: string, token: string) => {
    clearReconnect();
    conn?.close();
    sessionToken.set(token);
    activeCreds = { origin: relayOrigin, session: token };
    connState.set('connecting');
    statusError.set('');
    conn = openControlSocket({
      origin: relayOrigin,
      sessionToken: token,
      onOpen: () => {
        backoffMs = 1_000;
        booting.set(false);
        connState.set('connected');
        void (async () => {
          const me = await fetchMeInfo(relayOrigin, token);
          if (me) {
            userId.set(me.userId);
            isOwner.set(me.isOwner);
          }
        })();
        const ref = activeRef();
        if (ref) conn?.send({ t: 'sess.load', sessionId: ref.sessionId });
      },
      onClose: () => {
        booting.set(false);
        if (connState() !== 'error') connState.set('disconnected');
        scheduleReconnect();
      },
      onError: (err) => {
        booting.set(false);
        statusError.set(err);
        connState.set('error');
      },
      onMessage: handleMessage,
    });
  };

  const openSession = (deviceId: string, sessionId: string) => {
    statusError.set('');
    drawerOpen.set(false);
    activePane.set('chat');
    activeRef.set({ deviceId, sessionId });
    feed.set([]);
    decidedPerms.set({});
    answeredChoices.set({});
    conn?.send({ t: 'sess.load', sessionId });
  };

  const applyDeepLink = (rawUrl: string | null) => {
    if (!rawUrl) return;
    const route = parseDeepLink(rawUrl);
    if (!route) return;
    if (route.kind === 'session') {
      openSession(route.deviceId, route.sessionId);
    } else if (route.kind === 'goal') {
      activeRef.set(null);
      activePane.set('chat');
    } else if (route.kind === 'tab') {
      activeRef.set(null);
      activePane.set(route.tab === 'board' ? 'chat' : route.tab);
    }
  };

  const switchLang = () => {
    const next = toggleLocale();
    void Storage.setItem(STORAGE_LOCALE_KEY, next).catch(() => {});
  };

  const signIn = async () => {
    try {
      connState.set('connecting');
      statusError.set('');
      const relayOrigin = origin().trim();
      const token = await loginForSession(relayOrigin, accessKey().trim());
      accessKey.set('');
      try {
        await Storage.setItem(STORAGE_ORIGIN_KEY, relayOrigin);
        await Storage.setItem(STORAGE_SESSION_KEY, token);
      } catch {
        /* ignore storage errors */
      }
      connectWithSession(relayOrigin, token);
    } catch (e) {
      connState.set('error');
      statusError.set(e instanceof Error ? e.message : String(e));
    }
  };

  const startSso = (provider: 'github' | 'google') => {
    const cfg = authConfig();
    const base = provider === 'github' ? cfg.githubAuthUrl : cfg.googleAuthUrl;
    if (!base) return;
    const loc = browserLocation(bootUrl);
    const nextUrl = loc?.href ?? `${origin().trim()}/`;
    const target = `${base.replace(/\/+$/, '')}/login/${provider}?next=${encodeURIComponent(nextUrl)}`;
    const globalLoc = (globalThis as { location?: { href?: string } }).location;
    if (globalLoc) globalLoc.href = target;
  };

  const signOut = () => {
    activeCreds = null;
    sessionToken.set('');
    userId.set('owner');
    isOwner.set(true);
    clearReconnect();
    conn?.close();
    conn = null;
    for (const pending of pendingDevReqs.values()) pending.reject(new Error('Signed out'));
    pendingDevReqs.clear();
    connState.set('disconnected');
    devices.set([]);
    activeRef.set(null);
    feed.set([]);
    activePane.set('chat');
    void Storage.removeItem(STORAGE_SESSION_KEY).catch(() => {});
  };

  const decidePermission = (deviceId: string, sessionId: string, requestId: string, allow: boolean) => {
    decidedPerms.update((m) => ({ ...m, [requestId]: allow }));
    conn?.send({ t: 'perm.decision', deviceId, sessionId, requestId, allow });
  };

  const answerChoice = (deviceId: string, sessionId: string, choiceId: string, answer: string) => {
    answeredChoices.update((m) => ({ ...m, [choiceId]: answer }));
    conn?.send({ t: 'choice.answer', deviceId, sessionId, choiceId, answer });
  };

  const ignoreChoice = (deviceId: string, sessionId: string, choiceId: string) => {
    answeredChoices.update((m) => ({ ...m, [choiceId]: 'ignored' }));
    conn?.send({ t: 'choice.ignore', deviceId, sessionId, choiceId });
  };

  const saveE2eKey = (next: string) => {
    const clean = next.trim();
    e2eKey.set(clean);
    if (clean) void Storage.setItem(STORAGE_E2E_KEY, clean).catch(() => {});
    else void Storage.removeItem(STORAGE_E2E_KEY).catch(() => {});
  };

  const dispatchChat = (payload: DispatchPayload) => {
    const sessionId = makeSessionId();
    statusError.set('');
    const secret = e2eKey().trim();
    void (async () => {
      const prompt = secret ? await sealPrompt(secret, payload.prompt) : payload.prompt;
      conn?.send({
        t: 'task.new',
        sessionId,
        deviceId: payload.deviceId,
        cwd: payload.cwd,
        prompt,
        harness: payload.harness,
        goal: payload.goal,
        ...(payload.profile ? { profile: payload.profile } : {}),
        ...(payload.worktree ? { worktree: true } : {}),
      });
    })();
    openSession(payload.deviceId, sessionId);
  };

  const sendToActive = (prompt: string) => {
    const ref = activeRef();
    if (!ref) return;
    const secret = e2eKey().trim();
    void (async () => {
      const wire = secret ? await sealPrompt(secret, prompt) : prompt;
      conn?.send({ t: 'task.msg', deviceId: ref.deviceId, sessionId: ref.sessionId, prompt: wire });
    })();
  };

  const stopActive = () => {
    const ref = activeRef();
    if (ref) conn?.send({ t: 'task.stop', deviceId: ref.deviceId, sessionId: ref.sessionId });
  };

  // Boot deep links & saved credentials once.
  try {
    applyDeepLink(UrlScheme.url());
    UrlScheme.on('open', (ev) => applyDeepLink(ev.url));
  } catch {
    /* UrlScheme unavailable in headless test environments */
  }

  void (async () => {
    try {
      const savedLocale = await Storage.getItem(STORAGE_LOCALE_KEY);
      if (savedLocale === 'en' || savedLocale === 'zh') setLocale(savedLocale);
      const savedE2e = await Storage.getItem(STORAGE_E2E_KEY);
      if (savedE2e) e2eKey.set(savedE2e);
      const savedOrigin = await Storage.getItem(STORAGE_ORIGIN_KEY);
      if (savedOrigin && !isSameOriginWeb) origin.set(savedOrigin);
      const activeOrigin = origin().trim();

      // One-time magic link (`agents open`): redeem immediately with zero typing.
      const magic = extractMagicLink(bootUrl);
      if (magic) {
        const targetOrigin = magic.origin || activeOrigin;
        origin.set(targetOrigin);
        try {
          const redeemed = await redeemMagicCode(targetOrigin, magic.code);
          userId.set(redeemed.userId);
          isOwner.set(redeemed.isOwner);
          await Storage.setItem(STORAGE_ORIGIN_KEY, targetOrigin).catch(() => {});
          await Storage.setItem(STORAGE_SESSION_KEY, redeemed.session).catch(() => {});
          const hist = (globalThis as { history?: { replaceState?: (a: unknown, b: string, c: string) => void } })
            .history;
          hist?.replaceState?.(null, '', '/');
          connectWithSession(targetOrigin, redeemed.session);
          return;
        } catch (e) {
          statusError.set(e instanceof Error ? e.message : String(e));
        }
      }

      void (async () => {
        authConfig.set(await fetchRelayConfig(activeOrigin));
      })();
      const savedSession = await Storage.getItem(STORAGE_SESSION_KEY);
      if (savedOrigin && savedSession) {
        connectWithSession(isSameOriginWeb ? activeOrigin : savedOrigin, savedSession);
        return;
      }
      // Same-origin / cookie auto-login on Web (also catches SSO return with chaxus_session cookie).
      if (initialLoc) {
        const me = await fetchMeInfo(activeOrigin);
        if (me) {
          userId.set(me.userId);
          isOwner.set(me.isOwner);
          connectWithSession(activeOrigin, '');
          return;
        }
      }
      booting.set(false);
    } catch {
      booting.set(false);
    }
  })();

  return {
    origin,
    isSameOriginWeb,
    booting,
    accessKey,
    e2eKey,
    saveE2eKey,
    sessionToken,
    userId,
    isOwner,
    authConfig,
    connState,
    statusError,
    devices,
    activePane,
    viewportWidth,
    drawerOpen,
    filesOpen,
    workspaceFiles,
    pendingMention,
    activeRef,
    feed,
    isCompact,
    activeDevice,
    activeSession,
    pendingPermission,
    pendingChoice,
    needsYou,
    requestDevice,
    openSession,
    switchLang,
    signIn,
    startSso,
    signOut,
    decidePermission,
    answerChoice,
    ignoreChoice,
    dispatchChat,
    sendToActive,
    stopActive,
  };
}
