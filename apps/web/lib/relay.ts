/**
 * 中转客户端 —— 浏览器侧连中转，拿设备列表、开终端会话 (pty)。
 *
 * 与 ttyd 无关：网页只说 tether 中转协议，ttyd 的翻译由设备 agent 负责。
 */

import {
  PROTOCOL_VERSION,
  parseMessage,
  type DeviceInfo,
  type RelayToWeb,
  type WebToRelay,
} from '@alixex/tether-protocol';

export type ConnStatus = 'connecting' | 'open' | 'closed';

/** 一次终端会话的句柄（网页 ↔ 某设备）。 */
export interface PtySession {
  readonly sid: string;
  /** 发送输入到设备。 */
  write(data: string): void;
  resize(cols: number, rows: number): void;
  close(): void;
  /** 设备输出回调。 */
  onData(cb: (data: string) => void): void;
  /** 会话结束回调。 */
  onExit(cb: (code: number) => void): void;
}

interface SessionRec {
  onData?: (data: string) => void;
  onExit?: (code: number) => void;
}

export class RelayClient {
  private ws: WebSocket | null = null;
  private devices: DeviceInfo[] = [];
  private sessions = new Map<string, SessionRec>();
  private devicesCb?: (d: DeviceInfo[]) => void;
  private statusCb?: (s: ConnStatus) => void;
  private reconnectTimer?: number;
  private closedByUser = false;

  /**
   * @param url      中转 WS 基址
   * @param getToken 取当前 JWT；返回 null = 未登录（本地开发中转用 TETHER_DEV_USER 放行，故仍尝试连）。
   *                 每次重连都重新取，token 过期后换新的不用重建客户端。
   */
  constructor(
    private url: string,
    private getToken: () => string | null = () => null,
  ) {}

  connect(): void {
    this.closedByUser = false;
    this.statusCb?.('connecting');
    // 浏览器给 WebSocket 设不了自定义 header → JWT 只能走查询串。
    const q = new URLSearchParams({ role: 'web' });
    const token = this.getToken();
    if (token) q.set('token', token);
    const ws = new WebSocket(`${this.url}/ws?${q}`);
    this.ws = ws;

    ws.onopen = () => {
      this.statusCb?.('open');
      this.send({ t: 'web.hello', v: PROTOCOL_VERSION });
    };
    ws.onmessage = (ev) => {
      const msg = parseMessage<RelayToWeb>(String(ev.data));
      if (msg) this.handle(msg);
    };
    ws.onclose = () => {
      this.statusCb?.('closed');
      // 通知所有会话结束
      for (const rec of this.sessions.values()) rec.onExit?.(-1);
      this.sessions.clear();
      if (!this.closedByUser) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = window.setTimeout(() => this.connect(), 1500);
      }
    };
    ws.onerror = () => ws.close();
  }

  disconnect(): void {
    this.closedByUser = true;
    this.ws?.close();
  }

  onDevices(cb: (d: DeviceInfo[]) => void): void {
    this.devicesCb = cb;
    cb(this.devices);
  }
  onStatus(cb: (s: ConnStatus) => void): void {
    this.statusCb = cb;
  }
  getDevices(): DeviceInfo[] {
    return this.devices;
  }

  /** 对某设备开一条终端会话。opts.session/cwd 指定项目级 tmux 会话与目录（省略=设备级 main）。 */
  openPty(deviceId: string, cols: number, rows: number, opts?: { session?: string; cwd?: string }): PtySession {
    const sid = crypto.randomUUID();
    const rec: SessionRec = {};
    this.sessions.set(sid, rec);
    this.send({ t: 'pty.open', deviceId, sid, cols, rows, session: opts?.session, cwd: opts?.cwd });

    return {
      sid,
      write: (data) => this.send({ t: 'pty.input', sid, data }),
      resize: (c, r) => this.send({ t: 'pty.resize', sid, cols: c, rows: r }),
      close: () => {
        this.send({ t: 'pty.close', sid });
        this.sessions.delete(sid);
      },
      onData: (cb) => {
        rec.onData = cb;
      },
      onExit: (cb) => {
        rec.onExit = cb;
      },
    };
  }

  private handle(msg: RelayToWeb): void {
    switch (msg.t) {
      case 'web.ready':
      case 'devices':
        this.devices = msg.devices;
        this.devicesCb?.(this.devices);
        break;
      case 'pty.data':
        this.sessions.get(msg.sid)?.onData?.(msg.data);
        break;
      case 'pty.exit': {
        const rec = this.sessions.get(msg.sid);
        rec?.onExit?.(msg.code);
        this.sessions.delete(msg.sid);
        break;
      }
      case 'error':
        if (msg.sid) this.sessions.get(msg.sid)?.onExit?.(-1);
        console.warn('Relay error:', msg.message);
        break;
      case 'pong':
        break;
    }
  }

  private send(msg: WebToRelay): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
}
