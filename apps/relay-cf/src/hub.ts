/**
 * Hub —— 单实例 Durable Object,tether 的整个"内存路由 + 持久归属"。
 *
 * 连接两类(WebSocket Hibernation API,tag 区分):
 *   - 'web'            浏览器,可多开
 *   - 'cli:<deviceId>' 设备 CLI,每设备一条(新连接顶掉旧的)
 *
 * 持久化(DO 内置 SQLite):设备表 / 会话表 / 事件表。
 * 事件既实时扇出给所有 web,也按 seq 落库,网页随时能回放完整历史。
 *
 * 单实例是刻意的:这是单用户产品(共享密钥即身份),没有跨用户扩展问题。
 */
import { DurableObject } from 'cloudflare:workers';
import {
  parseMessage,
  type CliToRelay,
  type WebToRelayCtl,
  type RelayToCli,
  type RelayToWebCtl,
  type SessionEvent,
  type SessionSummary,
  type DeviceSummary,
  type PermissionRequest,
  type SessionStatus,
} from '@tether/protocol';

export interface Env {
  ASSETS: Fetcher;
  HUB: DurableObjectNamespace<Hub>;
  TETHER_KEY: string;
}

interface WsAttachment {
  role: 'web' | 'cli';
  deviceId?: string;
  /** 每条 CLI 连接唯一,用于区分"被顶替的旧连接"和"设备真掉线"(hibernation 下引用比较不可靠,见 2026-08-01-lessons)。 */
  connId?: string;
}

interface PendingHttp {
  resolve: (r: { status: number; headers: Record<string, string>; bodyB64: string }) => void;
  reject: (e: Error) => void;
  timer: number;
}

const SNAPSHOT_SESSION_LIMIT = 50;
const TUNNEL_TIMEOUT_MS = 20_000;
/** 设备掉线宽限期:CLI 重连退避最长 30s,超过它两倍还没回来才把会话判死。 */
const OFFLINE_GRACE_MS = 75_000;

export class Hub extends DurableObject<Env> {
  /** 预览隧道在途请求。仅存内存:有在途请求时 DO 不会休眠,丢失即超时,可接受。 */
  private pendingHttp = new Map<string, PendingHttp>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          projects TEXT NOT NULL DEFAULT '[]',
          last_seen INTEGER NOT NULL,
          disconnected_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS sessions (
          session_id TEXT PRIMARY KEY,
          device_id TEXT NOT NULL,
          cwd TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          pending TEXT
        );
        CREATE TABLE IF NOT EXISTS events (
          session_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          json TEXT NOT NULL,
          PRIMARY KEY (session_id, seq)
        );
      `);
      // 已上线的库缺新列时补上(SQLite 没有 ADD COLUMN IF NOT EXISTS)
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE devices ADD COLUMN disconnected_at INTEGER`);
      } catch {
        /* 列已存在 */
      }
    });
  }

  // ── WS 接入(Worker 已验过密钥) ──────────────────────────────────────────
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const role = request.headers.get('x-tether-role');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];

    if (role === 'cli') {
      const deviceId = request.headers.get('x-tether-device') || 'unknown';
      const name = decodeURIComponent(request.headers.get('x-tether-name') || deviceId);
      // 同设备重连:先关旧连接,避免双活
      for (const old of this.ctx.getWebSockets(`cli:${deviceId}`)) old.close(1012, 'replaced');
      this.ctx.acceptWebSocket(server, ['cli', `cli:${deviceId}`]);
      server.serializeAttachment({ role: 'cli', deviceId, connId: crypto.randomUUID() } satisfies WsAttachment);
      this.ctx.storage.sql.exec(
        `INSERT INTO devices (id, name, last_seen, disconnected_at) VALUES (?, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen, disconnected_at = NULL`,
        deviceId,
        name,
        Date.now(),
      );
      this.broadcastSnapshot();
    } else {
      this.ctx.acceptWebSocket(server, ['web']);
      server.serializeAttachment({ role: 'web' } satisfies WsAttachment);
      // 连上即推全量快照(hibernation 唤醒后也走这条路)
      this.sendTo(server, { t: 'snapshot', devices: this.buildSnapshot() });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string') return;
    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (!att) return;
    if (att.role === 'cli') this.onCli(ws, att.deviceId!, raw);
    else this.onWeb(ws, raw);
  }

  override async webSocketClose(ws: WebSocket): Promise<void> {
    await this.cliGone(ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    await this.cliGone(ws);
  }

  /**
   * 一条 CLI 连接消失(close 和 error 都走这)。两个坑,都踩过才有这段:
   * 1. 被新连接顶替(1012)时,旧 socket 的 close 回调会**晚于**新连接建立——
   *    此时同 tag 下已有别的 connId,设备并没有离线,直接标 error 会把活跃会话全误伤。
   * 2. 网络抖动重连(CLI 退避最长 30s)不该立刻判死会话——会话还在设备上跑着。
   *    只记 disconnected_at,交给 alarm 宽限期后仍未回来才标 error。
   */
  private async cliGone(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as WsAttachment | null;
    if (att?.role !== 'cli') return;
    const replaced = this.ctx
      .getWebSockets(`cli:${att.deviceId}`)
      .some((s) => (s.deserializeAttachment() as WsAttachment | null)?.connId !== att.connId);
    if (replaced) return;
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `UPDATE devices SET last_seen = ?, disconnected_at = ? WHERE id = ?`,
      now,
      now,
      att.deviceId!,
    );
    const cur = await this.ctx.storage.getAlarm();
    const at = now + OFFLINE_GRACE_MS;
    if (cur === null || cur > at) await this.ctx.storage.setAlarm(at);
    this.broadcastSnapshot();
  }

  /** 宽限期到:仍没回来的设备,把跑着的会话标 error,免得网页上永远"运行中"。 */
  override async alarm(): Promise<void> {
    const now = Date.now();
    const gone = this.ctx.storage.sql
      .exec<{ id: string; disconnected_at: number }>(
        `SELECT id, disconnected_at FROM devices WHERE disconnected_at IS NOT NULL`,
      )
      .toArray();
    let changed = false;
    let next: number | null = null;
    for (const d of gone) {
      if (this.ctx.getWebSockets(`cli:${d.id}`).length > 0) {
        // 已经回来了(fetch 时会清,这里兜底)
        this.ctx.storage.sql.exec(`UPDATE devices SET disconnected_at = NULL WHERE id = ?`, d.id);
        continue;
      }
      const deadline = d.disconnected_at + OFFLINE_GRACE_MS;
      if (deadline <= now) {
        this.ctx.storage.sql.exec(
          `UPDATE sessions SET status = 'error', pending = NULL, updated_at = ?
           WHERE device_id = ? AND status IN ('running', 'waiting')`,
          now,
          d.id,
        );
        this.ctx.storage.sql.exec(`UPDATE devices SET disconnected_at = NULL WHERE id = ?`, d.id);
        changed = true;
      } else {
        next = next === null ? deadline : Math.min(next, deadline);
      }
    }
    if (next !== null) await this.ctx.storage.setAlarm(next);
    if (changed) this.broadcastSnapshot();
  }

  // ── 设备 CLI 消息 ──────────────────────────────────────────────────────
  private onCli(ws: WebSocket, deviceId: string, raw: string): void {
    const msg = parseMessage<CliToRelay>(raw);
    if (!msg) return;
    switch (msg.t) {
      case 'cli.hello':
        this.ctx.storage.sql.exec(
          `UPDATE devices SET name = ?, projects = ?, last_seen = ? WHERE id = ?`,
          msg.name,
          JSON.stringify(msg.projects.slice(0, 50)),
          Date.now(),
          deviceId,
        );
        this.broadcastSnapshot();
        break;
      case 'sess.event':
        this.recordEvent(deviceId, msg.sessionId, msg.cwd, msg.event);
        break;
      case 'http.res': {
        const pending = this.pendingHttp.get(msg.reqId);
        if (pending) {
          this.pendingHttp.delete(msg.reqId);
          clearTimeout(pending.timer);
          pending.resolve({ status: msg.status, headers: msg.headers, bodyB64: msg.bodyB64 });
        }
        break;
      }
      case 'pong':
        break;
    }
  }

  /** 落库一条会话事件,维护会话行状态,并扇出给所有网页。 */
  private recordEvent(deviceId: string, sessionId: string, cwd: string, event: SessionEvent): void {
    const now = Date.now();
    const seqRow = this.ctx.storage.sql
      .exec<{ next: number }>(`SELECT COALESCE(MAX(seq), -1) + 1 AS next FROM events WHERE session_id = ?`, sessionId)
      .one();
    this.ctx.storage.sql.exec(
      `INSERT INTO events (session_id, seq, json) VALUES (?, ?, ?)`,
      sessionId,
      seqRow.next,
      JSON.stringify(event),
    );

    // 会话行可能还不存在(CLI 侧主动上报的会话,如 task.new 前的兜底)
    const title = event.kind === 'user' ? event.text.slice(0, 80) : '';
    this.ctx.storage.sql.exec(
      `INSERT INTO sessions (session_id, device_id, cwd, title, status, updated_at, pending)
       VALUES (?, ?, ?, ?, 'running', ?, NULL)
       ON CONFLICT(session_id) DO NOTHING`,
      sessionId,
      deviceId,
      cwd,
      title || '(会话)',
      now,
    );

    let status: SessionStatus | null = null;
    let pending: PermissionRequest | null | undefined; // undefined = 不改
    switch (event.kind) {
      case 'permission':
        status = 'waiting';
        pending = event.req;
        break;
      case 'decision':
        status = 'running';
        pending = null;
        break;
      case 'status':
        status = event.status;
        if (event.status !== 'waiting') pending = null;
        break;
      case 'result':
        status = event.ok ? 'done' : 'error';
        pending = null;
        break;
    }
    if (status !== null) {
      if (pending === undefined) {
        this.ctx.storage.sql.exec(
          `UPDATE sessions SET status = ?, updated_at = ? WHERE session_id = ?`,
          status,
          now,
          sessionId,
        );
      } else {
        this.ctx.storage.sql.exec(
          `UPDATE sessions SET status = ?, pending = ?, updated_at = ? WHERE session_id = ?`,
          status,
          pending ? JSON.stringify(pending) : null,
          now,
          sessionId,
        );
      }
    } else {
      this.ctx.storage.sql.exec(`UPDATE sessions SET updated_at = ? WHERE session_id = ?`, now, sessionId);
    }
    if (event.kind === 'user') {
      // 首条 user 消息兜底成标题(task.new 已设过则不覆盖空)
      this.ctx.storage.sql.exec(
        `UPDATE sessions SET title = ? WHERE session_id = ? AND (title = '' OR title = '(会话)')`,
        event.text.slice(0, 80),
        sessionId,
      );
    }

    this.broadcastWeb({ t: 'sess.event', deviceId, sessionId, cwd, event });
    // 状态类事件顺带刷快照(列表页的色标靠它)
    if (status !== null) this.broadcastSnapshot();
  }

  // ── 网页消息 ──────────────────────────────────────────────────────────
  private onWeb(ws: WebSocket, raw: string): void {
    const msg = parseMessage<WebToRelayCtl>(raw);
    if (!msg) return;
    switch (msg.t) {
      case 'task.new': {
        const cli = this.cliSocket(msg.deviceId);
        if (!cli) return this.sendTo(ws, { t: 'error', message: `设备 ${msg.deviceId} 不在线` });
        const sessionId = msg.sessionId;
        const now = Date.now();
        this.ctx.storage.sql.exec(
          // ON CONFLICT:网页重连后重发同一 sessionId 不该炸掉整条 WS
          `INSERT INTO sessions (session_id, device_id, cwd, title, status, updated_at, pending)
           VALUES (?, ?, ?, ?, 'running', ?, NULL)
           ON CONFLICT(session_id) DO NOTHING`,
          sessionId,
          msg.deviceId,
          msg.cwd,
          msg.prompt.slice(0, 80),
          now,
        );
        this.sendRaw(cli, { t: 'task.new', sessionId, cwd: msg.cwd, prompt: msg.prompt } satisfies RelayToCli);
        this.recordEvent(msg.deviceId, sessionId, msg.cwd, { kind: 'user', text: msg.prompt, ts: now });
        break;
      }
      case 'task.msg': {
        const cli = this.cliSocket(msg.deviceId);
        if (!cli) return this.sendTo(ws, { t: 'error', message: `设备 ${msg.deviceId} 不在线` });
        const cwd = this.sessionCwd(msg.sessionId);
        this.sendRaw(cli, { t: 'task.msg', sessionId: msg.sessionId, prompt: msg.prompt } satisfies RelayToCli);
        this.recordEvent(msg.deviceId, msg.sessionId, cwd, { kind: 'user', text: msg.prompt, ts: Date.now() });
        break;
      }
      case 'task.stop': {
        const cli = this.cliSocket(msg.deviceId);
        if (cli) this.sendRaw(cli, { t: 'task.stop', sessionId: msg.sessionId } satisfies RelayToCli);
        break;
      }
      case 'perm.decision': {
        const cli = this.cliSocket(msg.deviceId);
        if (!cli) return this.sendTo(ws, { t: 'error', message: `设备 ${msg.deviceId} 不在线` });
        this.sendRaw(cli, {
          t: 'perm.decision',
          sessionId: msg.sessionId,
          requestId: msg.requestId,
          allow: msg.allow,
        } satisfies RelayToCli);
        break;
      }
      case 'sess.load': {
        const events = this.ctx.storage.sql
          .exec<{ json: string }>(`SELECT json FROM events WHERE session_id = ? ORDER BY seq`, msg.sessionId)
          .toArray()
          .map((r) => JSON.parse(r.json) as SessionEvent);
        this.sendTo(ws, { t: 'sess.history', sessionId: msg.sessionId, events });
        break;
      }
      case 'ping':
        this.sendTo(ws, { t: 'pong' });
        break;
    }
  }

  // ── 预览隧道(Worker 经 RPC 调用) ──────────────────────────────────────
  async tunnel(
    deviceId: string,
    port: number,
    method: string,
    path: string,
    headers: Record<string, string>,
    bodyB64?: string,
  ): Promise<{ status: number; headers: Record<string, string>; bodyB64: string }> {
    const cli = this.cliSocket(deviceId);
    if (!cli) return { status: 502, headers: { 'content-type': 'text/plain' }, bodyB64: btoa('device offline') };
    const reqId = crypto.randomUUID();
    const result = new Promise<{ status: number; headers: Record<string, string>; bodyB64: string }>(
      (resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingHttp.delete(reqId);
          reject(new Error('tunnel timeout'));
        }, TUNNEL_TIMEOUT_MS) as unknown as number;
        this.pendingHttp.set(reqId, { resolve, reject, timer });
      },
    );
    this.sendRaw(cli, { t: 'http.req', reqId, port, method, path, headers, bodyB64 } satisfies RelayToCli);
    return result;
  }

  // ── 工具函数 ──────────────────────────────────────────────────────────
  private cliSocket(deviceId: string): WebSocket | null {
    return this.ctx.getWebSockets(`cli:${deviceId}`)[0] ?? null;
  }

  private sessionCwd(sessionId: string): string {
    const rows = this.ctx.storage.sql
      .exec<{ cwd: string }>(`SELECT cwd FROM sessions WHERE session_id = ?`, sessionId)
      .toArray();
    return rows[0]?.cwd ?? '';
  }

  private buildSnapshot(): DeviceSummary[] {
    const devices = this.ctx.storage.sql
      .exec<{ id: string; name: string; projects: string }>(`SELECT id, name, projects FROM devices ORDER BY name`)
      .toArray();
    const sessions = this.ctx.storage.sql
      .exec<{
        session_id: string;
        device_id: string;
        cwd: string;
        title: string;
        status: string;
        updated_at: number;
        pending: string | null;
      }>(
        `SELECT session_id, device_id, cwd, title, status, updated_at, pending
         FROM sessions ORDER BY updated_at DESC LIMIT ?`,
        SNAPSHOT_SESSION_LIMIT,
      )
      .toArray();
    return devices.map((d) => ({
      id: d.id,
      name: d.name,
      online: this.ctx.getWebSockets(`cli:${d.id}`).length > 0,
      projects: JSON.parse(d.projects) as string[],
      sessions: sessions
        .filter((s) => s.device_id === d.id)
        .map((s): SessionSummary => ({
          sessionId: s.session_id,
          deviceId: s.device_id,
          cwd: s.cwd,
          title: s.title,
          status: s.status as SessionStatus,
          updatedAt: s.updated_at,
          pending: s.pending ? (JSON.parse(s.pending) as PermissionRequest) : null,
        })),
    }));
  }

  private broadcastSnapshot(): void {
    this.broadcastWeb({ t: 'snapshot', devices: this.buildSnapshot() });
  }

  private broadcastWeb(msg: RelayToWebCtl): void {
    const raw = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets('web')) {
      try {
        ws.send(raw);
      } catch {
        /* 忽略,休眠/半关连接由运行时回收 */
      }
    }
  }

  private sendTo(ws: WebSocket, msg: RelayToWebCtl): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* ignore */
    }
  }

  private sendRaw(ws: WebSocket, msg: RelayToCli): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* ignore */
    }
  }
}
