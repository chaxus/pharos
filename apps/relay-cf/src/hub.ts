/**
 * Hub — the single Durable Object that is agents's entire routing layer.
 *
 * Two kinds of socket, separated by tag:
 *   - 'web'            browsers, any number of them
 *   - 'cli:<deviceId>' one per device; a new connection evicts the old one
 *
 * Persistence lives in storage.ts. Events are both fanned out to every browser
 * and appended to the log, so a page can replay history at any time.
 *
 * One instance per tenant: the Worker resolves who is asking and routes to their Hub, so
 * everything in here is already scoped to one account and never has to say so. Today there
 * is exactly one tenant (OWNER, proven by the shared key) — see auth.ts.
 */
import { DurableObject } from 'cloudflare:workers';
import {
  parseMessage,
  type CliToRelay,
  type WebToRelayCtl,
  type RelayToCli,
  type RelayToWebCtl,
  type SessionEvent,
} from '@alixex/agents-protocol';
import { deferred, withTimeout } from 'ranuts/utils';
import { HubStorage } from './storage.ts';
import type { Env } from './env.ts';
import { statusFromEvent } from './session-status.ts';
import { handleHubHttp } from './intake.ts';
import { forwardPushAnswer, hubPushOnEvent } from './hub-push.ts';
import { TaskLeases } from './task-lease.ts';
import { HubBudget, limitsFromEnv } from './budget.ts';
import { handleCliLease } from './hub-lease.ts';

interface WsAttachment {
  role: 'web' | 'cli';
  deviceId?: string;
  /** Unique per CLI connection, to tell "replaced by a newer socket" from "device went away". */
  connId?: string;
}

export interface TunnelResponse {
  status: number;
  headers: Record<string, string>;
  bodyB64: string;
}

const TUNNEL_TIMEOUT_MS = 20_000;
/** Ceiling on parked log/usage queries; an export chunks serially, so this is generous. */
const MAX_PENDING_DEV = 64;
/** CLI reconnect backoff tops out at 30s; wait twice that before declaring sessions dead. */
const OFFLINE_GRACE_MS = 75_000;
/** How stale a session's `updated_at` may get before it is worth another row write. */
const TOUCH_INTERVAL_MS = 10_000;
/** Ceiling on the throttle map, for the same reason as pendingDev: it is keyed by session id. */
const MAX_TOUCH_TRACKED = 200;

export class Hub extends DurableObject<Env> {
  private readonly store: HubStorage;
  private readonly leases: TaskLeases;
  private readonly budget: HubBudget;
  /** In-flight preview requests. Memory-only: an in-flight request keeps the DO awake, and losing one just times out. */
  private pendingHttp = new Map<string, (r: TunnelResponse) => void>();
  /**
   * In-flight log/usage queries, mapped to the browser socket that asked. Memory-only
   * for the same reason as pendingHttp — and bounded, because a device that accepts a
   * query and never answers would otherwise leave an entry behind every time.
   */
  private pendingDev = new Map<string, WebSocket>();
  /** sessionId → when `updated_at` was last persisted. Memory-only; see shouldTouch. */
  private lastTouch = new Map<string, number>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new HubStorage(ctx.storage.sql);
    this.leases = new TaskLeases(ctx.storage.sql);
    this.budget = new HubBudget(ctx.storage.sql, limitsFromEnv(env));
    ctx.blockConcurrencyWhile(async () => {
      this.store.init();
      this.leases.init();
      this.budget.init();
    });
  }

  // ── Socket setup (the Worker has already checked the key) ─────────────
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return handleHubHttp(request, {
        store: this.store,
        env: this.env,
        snapshot: () => this.snapshot(),
        cliSocket: (id) => this.cliSocket(id),
        sendCli: (ws, f) => this.sendCli(ws, f),
        recordEvent: (d, s, c, e) => this.recordEvent(d, s, c, e),
        forwardAnswer: (m) => forwardPushAnswer(m, this.cliSocket(m.deviceId), (ws, f) => this.sendCli(ws, f)),
      });
    }
    const role = request.headers.get('x-agents-role');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    if (role === 'cli') {
      const deviceId = request.headers.get('x-agents-device') || 'unknown';
      const name = decodeURIComponent(request.headers.get('x-agents-name') || deviceId);
      // Same device reconnecting: drop the stale socket so we never have two live.
      for (const old of this.ctx.getWebSockets(`cli:${deviceId}`)) old.close(1012, 'replaced');
      this.ctx.acceptWebSocket(server, ['cli', `cli:${deviceId}`]);
      server.serializeAttachment({ role: 'cli', deviceId, connId: crypto.randomUUID() } satisfies WsAttachment);
      this.store.markDeviceOnline(deviceId, name);
      this.broadcastSnapshot();
    } else {
      this.ctx.acceptWebSocket(server, ['web']);
      server.serializeAttachment({ role: 'web' } satisfies WsAttachment);
      // Push a full snapshot on connect (also covers waking from hibernation).
      this.sendWeb(server, { t: 'snapshot', devices: this.snapshot() });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string') return;
    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (!att) return;
    if (att.role === 'cli') this.onCli(att.deviceId!, raw);
    else this.onWeb(ws, raw);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.cliGone(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.cliGone(ws);
  }

  /**
   * A CLI socket went away (both close and error land here). Two traps, both hit for real:
   * 1. When a socket is replaced (1012) its close callback fires *after* the new
   *    connection is up. The device is fine; marking sessions failed here would
   *    kill every active session — hence the connId comparison.
   * 2. A flaky network (CLI backs off up to 30s) must not condemn sessions that
   *    are still running on the device. Record disconnected_at and let the alarm
   *    decide once the grace period is over.
   */
  private async cliGone(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (att?.role !== 'cli') return;
    const replaced = this.ctx
      .getWebSockets(`cli:${att.deviceId}`)
      .some((s) => (s.deserializeAttachment() as WsAttachment | null)?.connId !== att.connId);
    if (replaced) return;

    const now = Date.now();
    this.store.markDeviceDisconnected(att.deviceId!, now);
    const cur = await this.ctx.storage.getAlarm();
    const at = now + OFFLINE_GRACE_MS;
    if (cur === null || cur > at) await this.ctx.storage.setAlarm(at);
    this.broadcastSnapshot();
  }

  /** Grace period elapsed: devices still missing get their live sessions failed. */
  override async alarm(): Promise<void> {
    const now = Date.now();
    let changed = false;
    let next: number | null = null;

    for (const d of this.store.disconnectedDevices()) {
      if (this.cliSocket(d.id)) {
        this.store.clearDisconnected(d.id); // came back; fetch() usually clears this already
        continue;
      }
      const deadline = d.disconnected_at + OFFLINE_GRACE_MS;
      if (deadline <= now) {
        this.store.failRunningSessions(d.id, now);
        this.store.clearDisconnected(d.id);
        changed = true;
      } else {
        next = next === null ? deadline : Math.min(next, deadline);
      }
    }
    if (next !== null) await this.ctx.storage.setAlarm(next);
    if (changed) this.broadcastSnapshot();
  }

  // ── Messages from a device ────────────────────────────────────────────
  private onCli(deviceId: string, raw: string): void {
    const msg = parseMessage<CliToRelay>(raw);
    if (!msg) return;
    switch (msg.t) {
      case 'cli.hello':
        // profiles is absent from devices older than this field; treat that as "none offered".
        this.store.updateDeviceInfo(deviceId, msg.name, msg.projects, msg.profiles ?? [], msg.harnesses ?? []);
        this.broadcastSnapshot();
        break;
      case 'sess.event':
        this.recordEvent(deviceId, msg.sessionId, msg.cwd, msg.event);
        break;
      case 'http.res': {
        const resolve = this.pendingHttp.get(msg.reqId);
        if (resolve) {
          this.pendingHttp.delete(msg.reqId);
          resolve({ status: msg.status, headers: msg.headers, bodyB64: msg.bodyB64 });
        }
        break;
      }
      case 'dev.res': {
        // Back to whichever browser asked. Nothing is stored: logs and token counts
        // live on the device, and a stale copy here would only be a worse answer.
        const asker = this.pendingDev.get(msg.reqId);
        if (asker) {
          this.pendingDev.delete(msg.reqId);
          this.sendWeb(asker, { t: 'dev.res', reqId: msg.reqId, res: msg.res });
        }
        break;
      }
      case 'fleet.lease':
        handleCliLease(deviceId, msg, this.leases, (frame) => {
          const cli = this.cliSocket(deviceId);
          if (cli) this.sendCli(cli, frame);
        });
        break;
      case 'pong':
        break;
    }
  }

  /** Persist one session event, fold it into the session row, fan it out. */
  private recordEvent(deviceId: string, sessionId: string, cwd: string, event: SessionEvent): void {
    this.budget.record('event');
    const stored = this.store.appendEvent(sessionId, event);
    // The session row may not exist yet (a device can report before task.new).
    this.store.createSession(sessionId, deviceId, cwd, event.kind === 'user' ? event.text.slice(0, 80) : '(session)');

    const { status, pending, pendingChoice } = statusFromEvent(stored);
    if (status !== null) {
      this.store.setSessionStatus(sessionId, status, pending, pendingChoice);
      // That statement wrote updated_at too, so the throttle clock restarts here.
      this.noteTouched(sessionId);
    } else if (this.shouldTouch(sessionId)) {
      this.store.touchSession(sessionId, Date.now());
    }
    if (stored.kind === 'user') this.store.titleFromFirstMessage(sessionId, stored.text);

    this.broadcastWeb({ t: 'sess.event', deviceId, sessionId, cwd, event: stored });
    // Status changes drive the colour dots on the board — but only this session moved,
    // so send the one row rather than re-reading every device and 50 sessions.
    if (status !== null) {
      const session = this.store.sessionSummary(sessionId);
      if (session) this.broadcastWeb({ t: 'sess.update', deviceId, session });
    }
    hubPushOnEvent(this.store, this.env, deviceId, sessionId, stored, this.budget);
  }

  /**
   * Whether `updated_at` has drifted far enough to be worth a row write.
   *
   * It feeds only the board's `ORDER BY updated_at DESC` and a relative timestamp, so a few
   * seconds of drift is invisible — while writing it on *every* event spent about a third of
   * this object's entire write budget on a column nobody reads precisely.
   *
   * Memory-only, and correct when it is lost: hibernation clears the map, the next event
   * writes once, and the clock restarts. The cap is the same reasoning as pendingDev —
   * a map keyed by session id would otherwise grow for as long as the object lives.
   */
  private shouldTouch(sessionId: string): boolean {
    const last = this.lastTouch.get(sessionId);
    if (last !== undefined && Date.now() - last < TOUCH_INTERVAL_MS) return false;
    this.noteTouched(sessionId);
    return true;
  }

  private noteTouched(sessionId: string): void {
    if (this.lastTouch.size >= MAX_TOUCH_TRACKED && !this.lastTouch.has(sessionId)) {
      const oldest = this.lastTouch.keys().next().value;
      if (oldest !== undefined) this.lastTouch.delete(oldest);
    }
    this.lastTouch.set(sessionId, Date.now());
  }

  // ── Messages from a browser ───────────────────────────────────────────
  private onWeb(ws: WebSocket, raw: string): void {
    const msg = parseMessage<WebToRelayCtl>(raw);
    if (!msg) return;
    switch (msg.t) {
      case 'task.new': {
        const cli = this.requireCli(ws, msg.deviceId);
        if (!cli) return;
        // No silent default agent: the phone must name a harness (claude, codex, …).
        if (!msg.harness?.trim()) {
          this.sendWeb(ws, {
            t: 'error',
            message: 'Pick an agent before dispatching — there is no default harness.',
          });
          return;
        }
        this.store.createSession(
          msg.sessionId,
          msg.deviceId,
          msg.cwd,
          msg.prompt.slice(0, 80),
          msg.profile,
          msg.harness,
        );
        // The profile is a name, not a secret: the device resolves it against its own
        // config, so no provider key ever reaches the relay.
        this.sendCli(cli, {
          t: 'task.new',
          sessionId: msg.sessionId,
          cwd: msg.cwd,
          prompt: msg.prompt,
          harness: msg.harness,
          ...(msg.profile ? { profile: msg.profile } : {}),
          ...(msg.model ? { model: msg.model } : {}),
          ...(msg.goal ? { goal: true } : {}),
          ...(msg.worktree ? { worktree: true } : {}),
        });
        this.recordEvent(msg.deviceId, msg.sessionId, msg.cwd, { kind: 'user', text: msg.prompt, ts: Date.now() });
        break;
      }
      case 'task.msg': {
        const cli = this.requireCli(ws, msg.deviceId);
        if (!cli) return;
        this.sendCli(cli, { t: 'task.msg', sessionId: msg.sessionId, prompt: msg.prompt });
        this.recordEvent(msg.deviceId, msg.sessionId, this.store.sessionCwd(msg.sessionId), {
          kind: 'user',
          text: msg.prompt,
          ts: Date.now(),
        });
        break;
      }
      case 'task.stop': {
        // requireCli, not cliSocket: this was the one browser command that dropped silently
        // when the device was gone, so Stop looked broken rather than unreachable. Three of
        // the four commands here already answer with an error; the odd one out was the bug.
        const cli = this.requireCli(ws, msg.deviceId);
        if (!cli) return;
        this.sendCli(cli, { t: 'task.stop', sessionId: msg.sessionId });
        break;
      }
      case 'perm.decision': {
        const cli = this.requireCli(ws, msg.deviceId);
        if (!cli) return;
        this.sendCli(cli, {
          t: 'perm.decision',
          sessionId: msg.sessionId,
          requestId: msg.requestId,
          allow: msg.allow,
        });
        break;
      }
      case 'choice.answer': {
        const cli = this.requireCli(ws, msg.deviceId);
        if (!cli) return;
        this.sendCli(cli, {
          t: 'choice.answer',
          sessionId: msg.sessionId,
          choiceId: msg.choiceId,
          answer: msg.answer,
        });
        break;
      }
      case 'choice.ignore': {
        const cli = this.requireCli(ws, msg.deviceId);
        if (!cli) return;
        this.sendCli(cli, { t: 'choice.ignore', sessionId: msg.sessionId, choiceId: msg.choiceId });
        break;
      }
      case 'sess.load': {
        if (!this.budget.allow('history')) {
          this.sendWeb(ws, { t: 'sess.history', sessionId: msg.sessionId, events: [], truncated: true });
          break;
        }
        const { events, truncated } = this.store.history(msg.sessionId);
        this.sendWeb(ws, { t: 'sess.history', sessionId: msg.sessionId, events, truncated });
        break;
      }
      case 'dev.req': {
        const cli = this.cliSocket(msg.deviceId);
        if (!cli) {
          this.sendWeb(ws, { t: 'dev.res', reqId: msg.reqId, res: { k: 'error', message: 'device offline' } });
          return;
        }
        this.rememberDevRequest(msg.reqId, ws);
        this.sendCli(cli, { t: 'dev.req', reqId: msg.reqId, req: msg.req });
        break;
      }
      case 'ping':
        this.sendWeb(ws, { t: 'pong' });
        break;
    }
  }

  /**
   * Park a device query against the socket that asked for it, dropping the oldest if the
   * map has grown past what any real user could have in flight. Map iteration is insertion
   * ordered, so the first key is the oldest.
   */
  private rememberDevRequest(reqId: string, ws: WebSocket): void {
    if (this.pendingDev.size >= MAX_PENDING_DEV) {
      const oldest = this.pendingDev.keys().next().value;
      if (oldest !== undefined) this.pendingDev.delete(oldest);
    }
    this.pendingDev.set(reqId, ws);
  }

  // ── Preview tunnel (called over RPC by the Worker) ─────────────────────
  async tunnel(
    deviceId: string,
    port: number,
    method: string,
    path: string,
    headers: Record<string, string>,
    bodyB64?: string,
  ): Promise<TunnelResponse> {
    const cli = this.cliSocket(deviceId);
    if (!cli) return { status: 502, headers: { 'content-type': 'text/plain' }, bodyB64: btoa('device offline') };

    const reqId = crypto.randomUUID();
    const pending = deferred<TunnelResponse>();
    this.pendingHttp.set(reqId, pending.resolve);
    this.sendCli(cli, { t: 'http.req', reqId, port, method, path, headers, bodyB64 });
    // withTimeout always clears its timer, including when the response wins the
    // race — the hand-rolled version leaked one per request.
    return withTimeout(pending.promise, TUNNEL_TIMEOUT_MS, {
      message: 'tunnel timeout',
      onTimeout: () => this.pendingHttp.delete(reqId),
    });
  }

  /**
   * Account deletion, the real kind — called over RPC when a user deletes their account.
   * `deleteAll()` drops every table this instance owns (sessions, events, everything the
   * multi-tenant plan §11 calls out as data this deployment holds in trust); there's nothing
   * partial about it, because a "delete most of it" is the kind of bug that survives review.
   * Closing every open socket first means a browser or device that was mid-session doesn't
   * keep talking to a Hub whose storage is about to disappear out from under it.
   */
  async wipe(): Promise<void> {
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(1000, 'account deleted');
      } catch {
        /* already closing/closed */
      }
    }
    await this.ctx.storage.deleteAll();
  }

  // ── Helpers ───────────────────────────────────────────────────────────
  private cliSocket(deviceId: string): WebSocket | null {
    return this.ctx.getWebSockets(`cli:${deviceId}`)[0] ?? null;
  }

  /** Resolve a device socket or tell the browser it's offline. */
  private requireCli(ws: WebSocket, deviceId: string): WebSocket | null {
    const cli = this.cliSocket(deviceId);
    if (!cli) this.sendWeb(ws, { t: 'error', message: `device ${deviceId} is offline` });
    return cli;
  }

  private snapshot() {
    return this.store.snapshot((id) => this.ctx.getWebSockets(`cli:${id}`).length > 0);
  }

  private broadcastSnapshot(): void {
    this.broadcastWeb({ t: 'snapshot', devices: this.snapshot() });
  }

  private broadcastWeb(msg: RelayToWebCtl): void {
    const raw = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets('web')) {
      try {
        ws.send(raw);
      } catch {
        /* hibernating or half-closed sockets are reclaimed by the runtime */
      }
    }
  }

  private sendWeb(ws: WebSocket, msg: RelayToWebCtl): void {
    this.trySend(ws, msg);
  }

  private sendCli(ws: WebSocket, msg: RelayToCli): void {
    this.trySend(ws, msg);
  }

  private trySend(ws: WebSocket, msg: RelayToWebCtl | RelayToCli): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* ignore */
    }
  }
}
