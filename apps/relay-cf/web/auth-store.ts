/**
 * Sign-in and device pairing: everything the console does before, and instead of, a
 * WebSocket.
 *
 * Kept apart from the main store because it touches the relay only over `fetch` and hands
 * back one call — `connect` — when a session turns out to be real. The `/link` route never
 * opens a socket at all: it shows one card and a decision.
 */
import { signal } from 'ranui/builder';
import message from 'ranui/message';
import { localStorageGetItem, localStorageSetItem } from 'ranuts/utils';
import { t } from './lib/i18n.ts';

/**
 * Bumped in the key, not migrated in place, if the copy ever changes in a way that matters —
 * a stale "yes I agreed" from a different, older notice is not consent to this one.
 */
const TOS_KEY = 'agents:tos-accepted-v1';

export type PairingStatus = 'idle' | 'loading' | 'ready' | 'deciding' | 'approved' | 'denied' | 'error';

export interface PairingInfo {
  deviceName: string;
  originIp: string | null;
}

/**
 * Full-page navigation, not a fetch: /start ends in a 302 chain to the provider and back.
 * One function for both buttons — they differ only in which base URL and provider they pass,
 * and the identity service is the same one either way.
 */
export function loginWithProvider(provider: 'github' | 'google', base: string | null): void {
  if (!base) return;
  const returnTo = `${location.origin}/app`;
  location.href = `${base}/start?provider=${provider}&return_to=${encodeURIComponent(returnTo)}`;
}

export function createAuthStore(deps: {
  /** The shared-key field on the login screen. */
  loginKey: () => HTMLInputElement | null;
  /** Called once a session is confirmed on a route that needs live data. */
  connect: () => void;
}) {
  const [authed, setAuthed] = signal<boolean>(false);
  /** null = don't know yet / not offered on this deployment. Set by loadConfig() below. */
  const [githubAuthUrl, setGithubAuthUrl] = signal<string | null>(null);
  const [googleAuthUrl, setGoogleAuthUrl] = signal<string | null>(null);
  /**
   * Read once at store creation, not on every render: storage is synchronous but still an I/O
   * call, and this only changes through acceptTos() below.
   *
   * Read and write both go through the guarded helpers: access throws in a third-party iframe
   * with cookies blocked, and writes throw in Safari private mode and at quota. Accepting the
   * terms is the one step between a visitor and the app, so a storage failure has to cost the
   * persistence, never the click.
   */
  const [tosAccepted, setTosAccepted] = signal<boolean>(localStorageGetItem(TOS_KEY) === '1');

  /**
   * True for the whole life of this page load: there is no client-side router here, `/link`
   * is a distinct page load (see index.ts, which serves it the same app.html as `/app`), so
   * the path can't change out from under a mounted store — reading it once is enough.
   */
  const isLinkRoute = typeof location !== 'undefined' && location.pathname === '/link';
  const [linkCode] = signal<string>(
    typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('code') ?? '') : '',
  );
  const [pairingStatus, setPairingStatus] = signal<PairingStatus>('idle');
  const [pairingInfo, setPairingInfo] = signal<PairingInfo | null>(null);
  const [pairingError, setPairingError] = signal<string>('');

  /** Which OAuth buttons this deployment offers — unauthenticated, so it's safe before login. */
  async function loadConfig(): Promise<void> {
    const r = await fetch('/api/config');
    if (!r.ok) return;
    const body = (await r.json()) as { githubAuthUrl: string | null; googleAuthUrl: string | null };
    setGithubAuthUrl(body.githubAuthUrl);
    setGoogleAuthUrl(body.googleAuthUrl);
  }

  async function login(): Promise<void> {
    const key = deps.loginKey()?.value ?? '';
    const r = await fetch('/api/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    });
    if (r.status === 204) {
      setAuthed(true);
      deps.connect();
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
      else deps.connect();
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
      setPairingInfo((await r.json()) as PairingInfo);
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

  /** The only action this gate needs — persisted, so it doesn't ask again on the next visit. */
  function acceptTos(): void {
    setTosAccepted(true);
    localStorageSetItem(TOS_KEY, '1');
  }

  return {
    authed,
    tosAccepted,
    githubAuthUrl,
    googleAuthUrl,
    isLinkRoute,
    pairingStatus,
    pairingInfo,
    pairingError,
    login,
    loginWithProvider,
    loadConfig,
    restoreSession,
    acceptTos,
    decideLinkPairing,
  };
}
