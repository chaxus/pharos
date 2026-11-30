/**
 * Everything a deployment configures, in one place.
 *
 * This lived in hub.ts, which made the Durable Object the canonical home of settings it
 * mostly does not read — `api.ts` was already importing `Env` *through* the routing layer to
 * reach a binding. Bindings and vars are their own responsibility: what a fork must set to
 * get a working deployment, and what each thing is off by default.
 *
 * Everything optional here is optional on purpose. A fork deployed with nothing but
 * `AGENTS_KEY` works: no identity provider, no notifications, no indexing.
 */
import type { Hub } from './hub.ts';
import type { Limiter } from './limiter.ts';
import type { Directory } from './directory.ts';
import type { VNextEcho } from './vnext/echo.ts';

export interface Env {
  ASSETS: Fetcher;
  HUB: DurableObjectNamespace<Hub>;
  /** Login rate limiting, sharded by client IP. Separate because login precedes identity. */
  LIMITER: DurableObjectNamespace<Limiter>;
  /** Accounts, devices and pairing codes. One instance — see directory.ts. */
  DIRECTORY: DurableObjectNamespace<Directory>;
  /** Phase-0+ vNext control-plane rooms (hibernation WebSocket). */
  VNEXT_ECHO: DurableObjectNamespace<VNextEcho>;
  AGENTS_KEY: string;
  /**
   * Base64 Ed25519 public key (raw, not PKCS8/SPKI) of the shared identity service
   * (`chaxus/auth`). Unset by default — GitHub sign-in is off, only AGENTS_KEY works.
   * Not a secret: a public key gives no way to mint sessions, only verify them.
   * See `notes/implemented/feature/2026-08-09-github-login-cli-pairing.md`.
   */
  AUTH_PUBLIC_KEY?: string;
  /**
   * Origin of the shared identity service, e.g. `https://auth.example.com` — where the login
   * page sends the browser to start GitHub sign-in. Kept separate from AUTH_PUBLIC_KEY rather
   * than derived from it: one says *where* to send the browser, the other *whose signature*
   * to trust once it's back, and a migration (new domain, same key) is a real scenario these
   * being independent handles for free. The login button only renders when both are set —
   * either alone is a dead end, not a degraded mode.
   */
  AUTH_SERVICE_URL?: string;
  /**
   * Any non-empty value: whether the identity service at AUTH_SERVICE_URL has Google sign-in
   * configured (it verifies sessions the same way regardless of provider — this only decides
   * whether the login page's Google button is worth showing). Two deployments, two secrets
   * each side manages independently, so this one has to be told rather than derived — same
   * reasoning as AUTH_PUBLIC_KEY/AUTH_SERVICE_URL being separate handles.
   */
  GOOGLE_LOGIN_ENABLED?: string;
  /** Cap on distinct registered accounts. See accounts.ts for the default when unset. */
  MAX_USERS?: string;
  /**
   * Public URL of this deployment, e.g. https://agents.example.com. Optional and
   * unset by default: it controls whether the landing page may be indexed (see the
   * "Indexing" note in index.ts), and labels sign-in notifications.
   */
  PUBLIC_SITE_URL?: string;
  /**
   * Optional Google Analytics 4 measurement ID (e.g. `G-XXXXXXXXXX`). Unset by
   * default on forks (no tracking); set to `off` to disable explicitly.
   */
  GA_MEASUREMENT_ID?: string;
  /**
   * Optional Lark / Feishu webhook for sign-in notifications. Unset — the default —
   * disables them entirely. Both are secrets: `wrangler secret put`, never the repo.
   */
  LARK_WEBHOOK_URL?: string;
  LARK_WEBHOOK_SECRET?: string;
  /**
   * Web Push VAPID key pair (optional). Public key is served to the console;
   * private key stays a Worker secret. Without both, subscriptions still store
   * and `/api/push/answer` works — encrypted delivery is skipped.
   */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** mailto: or https: contact claim in the VAPID JWT. Defaults from PUBLIC_SITE_URL. */
  VAPID_SUBJECT?: string;
  /**
   * CF Free TARGET discipline (optional). Steady-state stays under
   * `BUDGET_TARGET_RATIO` of the daily caps; over target, push/history shed.
   */
  BUDGET_TARGET_RATIO?: string;
  BUDGET_MAX_EVENTS?: string;
  BUDGET_MAX_PUSH?: string;
  BUDGET_MAX_HISTORY?: string;
}
