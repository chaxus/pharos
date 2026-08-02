/**
 * agents 设备 agent —— 常驻每台设备，主动出站连中转，注册 deviceId。
 *
 * 收到网页发来的终端会话请求 (pty.open) 时，在本地连接 ttyd（loopback），
 * 把中转协议 ↔ ttyd 协议互译，双向桥接终端 I/O。复用 ttyd + tmux（会话持久）。
 *
 * ttyd 协议：GET /token → WS /ws(子协议 tty) → 首帧 {AuthToken,columns,rows}；
 *   之后 客户端帧首字节 '0'=输入 '1'=resize；服务端帧首字节 '0'=输出 '1'=标题。
 */

import { hostname } from 'node:os';
import WebSocket from 'ws';
import { PROTOCOL_VERSION, parseMessage, type AgentToRelay, type RelayToAgent } from '@alixex/agents-protocol';

const RELAY_URL = requireEnv('RELAY_URL');
// 多租户：每台设备一枚独立可吊销令牌（DEVICE_TOKEN）。deviceId/name 由中转按令牌查库确定，
// 这里自报的仅作兼容、会被忽略。
const DEVICE_TOKEN = requireEnv('DEVICE_TOKEN');
const DEVICE_ID = process.env.DEVICE_ID || hostname();
const DEVICE_NAME = process.env.DEVICE_NAME || DEVICE_ID;
const TTYD_URL = process.env.TTYD_URL || 'http://127.0.0.1:7681';
const TTYD_CRED = process.env.TTYD_CRED || '';

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing environment variable ${name} (copy .env.example to .env)`);
    process.exit(1);
  }
  return v;
}

/** 每个 sid 对应一条到本地 ttyd 的连接。 */
const ptys = new Map<string, WebSocket>();

/**
 * 每个 sid 的**最新**终端尺寸。
 *
 * 为什么需要它：网页发完 `pty.open` 后会立刻（同一个 tick 内）发一条 `pty.resize`——
 * 因为它要先把 xterm 挂到 DOM、fit 出真实行列数才知道尺寸，而 `pty.open` 那次是占位值。
 * 但 agent 这边 `openPty` 要先 `await fetch(/token)` 才建到 ttyd 的连接，
 * 于是 resize 到达时 `ptys` 里还没有这个 sid，**消息被静默丢弃**，
 * ttyd/tmux 就永远停在占位尺寸上（症状：首屏排版错乱、提示符不见、状态栏重影，
 * 直到用户手动缩放一次窗口才恢复）。
 *
 * 所以尺寸单独记一份：任何时候来的 resize 都先存这里，连接就绪时用最新值发首帧。
 */
const sizes = new Map<string, { cols: number; rows: number }>();

/** 只在连接真正 OPEN 时发；CONNECTING 状态下调用 ws.send 会抛异常。 */
function sendToPty(sid: string, payload: string): void {
  const ws = ptys.get(sid);
  if (ws?.readyState === WebSocket.OPEN) ws.send(Buffer.from(payload, 'utf8'));
}

let relay: WebSocket | null = null;
let backoff = 1000;

function connect(): void {
  const q = new URLSearchParams({ role: 'agent', token: DEVICE_TOKEN, deviceId: DEVICE_ID, name: DEVICE_NAME });
  const sock = new WebSocket(`${RELAY_URL}/ws?${q}`);
  relay = sock;

  sock.on('open', () => {
    backoff = 1000;
    console.log('Connected to relay', RELAY_URL, 'as', DEVICE_ID);
    up({ t: 'agent.hello', deviceId: DEVICE_ID, name: DEVICE_NAME, token: DEVICE_TOKEN, v: PROTOCOL_VERSION });
  });
  sock.on('message', (raw: WebSocket.RawData) => {
    const msg = parseMessage<RelayToAgent>(raw.toString());
    if (msg) handle(msg);
  });
  sock.on('close', () => {
    for (const ws of ptys.values()) safeClose(ws);
    ptys.clear();
    sizes.clear();
    console.warn(`Disconnected from the relay; retrying in ${backoff}ms…`);
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 30_000);
  });
  sock.on('error', (e: Error) => console.error('Relay connection error:', e.message));
}

function handle(msg: RelayToAgent): void {
  switch (msg.t) {
    case 'pty.open':
      void openPty(msg.sid, msg.cols, msg.rows, msg.session, msg.cwd);
      break;
    case 'pty.input':
      sendToPty(msg.sid, '0' + msg.data);
      break;
    case 'pty.resize':
      // 先记下最新尺寸（连接可能还没建好），再尽力下发。
      sizes.set(msg.sid, { cols: msg.cols, rows: msg.rows });
      sendToPty(msg.sid, '1' + JSON.stringify({ columns: msg.cols, rows: msg.rows }));
      break;
    case 'pty.close':
      safeClose(ptys.get(msg.sid));
      ptys.delete(msg.sid);
      sizes.delete(msg.sid);
      break;
    case 'ping':
      up({ t: 'pong' });
      break;
  }
}

async function openPty(sid: string, cols: number, rows: number, session?: string, cwd?: string): Promise<void> {
  sizes.set(sid, { cols, rows }); // 占位尺寸；下面 await 期间可能被 pty.resize 覆盖成真实值
  const headers: Record<string, string> = {};
  if (TTYD_CRED) headers.Authorization = 'Basic ' + Buffer.from(TTYD_CRED).toString('base64');

  // 拿 ttyd token（有些配置需要）。
  let token = '';
  try {
    const r = await fetch(`${TTYD_URL}/token`, { headers });
    if (r.ok) token = ((await r.json()) as { token?: string }).token ?? '';
  } catch {
    /* 无 token 也可能可连 */
  }

  // ttyd 需以 `-a` 启动 + 一个 launcher 脚本；这里把 会话名/目录 作为命令行参数传过去
  // （launcher: $1=会话名 默认 main，$2=目录 可选）。设备级不传参 → 默认 main。
  const q = new URLSearchParams();
  if (session) {
    q.append('arg', session);
    if (cwd) q.append('arg', cwd);
  }
  const qs = q.toString();
  const wsUrl = TTYD_URL.replace(/^http/, 'ws') + '/ws' + (qs ? `?${qs}` : '');
  const tw = new WebSocket(wsUrl, ['tty'], { headers });
  ptys.set(sid, tw);

  tw.on('open', () => {
    // 用**最新**尺寸而不是 pty.open 时的占位值——await 期间网页多半已经发过真实尺寸了。
    const s = sizes.get(sid) ?? { cols, rows };
    tw.send(Buffer.from(JSON.stringify({ AuthToken: token, columns: s.cols, rows: s.rows })));
  });
  tw.on('message', (raw: WebSocket.RawData) => {
    const buf = raw as Buffer;
    if (buf.length === 0) return;
    const cmd = String.fromCharCode(buf[0]!);
    if (cmd === '0') up({ t: 'pty.data', sid, data: buf.subarray(1).toString('utf8') });
    // '1' 标题 / '2' 偏好：忽略
  });
  tw.on('close', () => {
    up({ t: 'pty.exit', sid, code: 0 });
    ptys.delete(sid);
    sizes.delete(sid);
  });
  tw.on('error', (e: Error) => {
    up({ t: 'pty.data', sid, data: `\r\n[本地 ttyd 连接失败：${e.message}]\r\n` });
    up({ t: 'pty.exit', sid, code: -1 });
    ptys.delete(sid);
    sizes.delete(sid);
  });
}

function up(msg: AgentToRelay): void {
  if (relay?.readyState === WebSocket.OPEN) relay.send(JSON.stringify(msg));
}
function safeClose(ws?: WebSocket): void {
  try {
    ws?.close();
  } catch {
    /* ignore */
  }
}

connect();
console.log('agents agent started as', DEVICE_ID, '→ local', TTYD_URL);
