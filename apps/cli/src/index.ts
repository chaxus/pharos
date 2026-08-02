/**
 * tether 设备端 CLI —— 这台机器上唯一要装的东西。
 *
 * 职责:
 *   1. 出站 WSS 连中转(CF Worker),断线指数退避重连
 *   2. 收派活 → SessionHost(Agent SDK)执行,事件流回传
 *   3. 收权限决定 → 放行/拒绝挂起的工具调用
 *   4. 收预览隧道请求 → fetch 本机 127.0.0.1:<port> 回传
 *
 * 配置 ~/.tether.json:{ url, key, name?, projects?: string[] }
 * 首次运行交互式创建;TETHER_URL / TETHER_KEY 环境变量可覆盖。
 */
import { homedir, hostname } from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import WebSocket from 'ws';
import { CONTROL_VERSION, parseMessage, type CliToRelay, type RelayToCli } from '@tether/protocol';
import { SessionHost } from './session.ts';

const CONFIG_PATH = join(homedir(), '.tether.json');
/** 只读类工具免批准;写/执行类(Bash、Edit、Write…)一律走网页批准。 */
const DEFAULT_ALLOWED_TOOLS = ['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'TodoWrite', 'Task'];
const TUNNEL_BODY_LIMIT = 8 * 1024 * 1024;

interface Config {
  url: string;
  key: string;
  name?: string;
  projects?: string[];
  allowedTools?: string[];
  /** 不设 = 跟随本机 claude 配置;设 'default' 可强制所有工具走网页批准。 */
  permissionMode?: 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk';
}

async function loadConfig(): Promise<Config> {
  let cfg: Partial<Config> = {};
  try {
    cfg = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as Partial<Config>;
  } catch {
    /* 没有配置文件,走首次设置 */
  }
  if (process.env.TETHER_URL) cfg.url = process.env.TETHER_URL;
  if (process.env.TETHER_KEY) cfg.key = process.env.TETHER_KEY;

  if (!cfg.url || !cfg.key) {
    console.log('tether 首次设置(写入 ~/.tether.json)');
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    cfg.url = cfg.url || (await rl.question('中转地址(如 https://tether.xxx.workers.dev):')).trim();
    cfg.key = cfg.key || (await rl.question('访问密钥(TETHER_KEY):')).trim();
    rl.close();
    if (!cfg.url || !cfg.key) {
      console.error('地址和密钥都不能为空');
      process.exit(1);
    }
    writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n');
    console.log(`已保存 ${CONFIG_PATH}(想加常用项目目录,编辑该文件的 projects 数组)`);
  }
  return cfg as Config;
}

const config = await loadConfig();
const DEVICE_ID = hostname();
const DEVICE_NAME = config.name || DEVICE_ID.replace(/\.local$/, '');
const sessions = new Map<string, SessionHost>();

let ws: WebSocket | null = null;
let backoff = 1000;
let heartbeat: ReturnType<typeof setInterval> | null = null;

function connect(): void {
  const base = config.url.replace(/^http/, 'ws').replace(/\/$/, '');
  // 密钥走 header 不走查询串:URL 会进中转侧请求日志
  const q = new URLSearchParams({ role: 'cli', device: DEVICE_ID, name: DEVICE_NAME });
  const sock = new WebSocket(`${base}/ws?${q}`, { headers: { 'x-tether-key': config.key } });
  ws = sock;

  sock.on('open', () => {
    backoff = 1000;
    console.log(`已连接 ${config.url},设备 ${DEVICE_NAME}`);
    up({ t: 'cli.hello', name: DEVICE_NAME, projects: config.projects ?? [], v: CONTROL_VERSION });
    // NAT/代理会掐空闲连接,protocol-level ping 保活(CF 侧自动回 pong,不吵醒 DO)
    heartbeat = setInterval(() => sock.ping(), 30_000);
  });
  sock.on('message', (raw) => {
    const msg = parseMessage<RelayToCli>(raw.toString());
    if (msg) void handle(msg);
  });
  sock.on('close', (code) => {
    if (heartbeat) clearInterval(heartbeat);
    if (code === 1012) console.log('被新连接顶替(同一设备重复启动?),不再重连');
    else {
      console.warn(`与中转断开,${backoff}ms 后重连…`);
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 30_000);
    }
  });
  sock.on('error', (e) => console.error('连接错误:', e.message));
}

async function handle(msg: RelayToCli): Promise<void> {
  switch (msg.t) {
    case 'task.new': {
      const host = new SessionHost({
        sessionId: msg.sessionId,
        cwd: msg.cwd,
        allowedTools: config.allowedTools ?? DEFAULT_ALLOWED_TOOLS,
        permissionMode: config.permissionMode,
        emit: (event) => up({ t: 'sess.event', sessionId: msg.sessionId, cwd: msg.cwd, event }),
      });
      sessions.set(msg.sessionId, host);
      console.log(`新任务 [${msg.sessionId.slice(0, 8)}] ${msg.cwd}:${msg.prompt.slice(0, 60)}`);
      host.enqueue(msg.prompt);
      break;
    }
    case 'task.msg':
      sessions.get(msg.sessionId)?.enqueue(msg.prompt);
      break;
    case 'task.stop':
      await sessions.get(msg.sessionId)?.stop();
      break;
    case 'perm.decision':
      sessions.get(msg.sessionId)?.decide(msg.requestId, msg.allow);
      break;
    case 'http.req':
      void tunnel(msg);
      break;
    case 'ping':
      up({ t: 'pong' });
      break;
  }
}

/** 预览隧道:替浏览器访问本机 dev server。 */
async function tunnel(msg: Extract<RelayToCli, { t: 'http.req' }>): Promise<void> {
  const respond = (status: number, headers: Record<string, string>, body: Uint8Array) =>
    up({ t: 'http.res', reqId: msg.reqId, status, headers, bodyB64: Buffer.from(body).toString('base64') });
  try {
    const init: RequestInit = {
      method: msg.method,
      headers: msg.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    };
    if (msg.bodyB64 && msg.method !== 'GET' && msg.method !== 'HEAD') {
      init.body = Buffer.from(msg.bodyB64, 'base64');
    }
    const res = await fetch(`http://127.0.0.1:${msg.port}${msg.path}`, init);
    const body = new Uint8Array(await res.arrayBuffer());
    if (body.length > TUNNEL_BODY_LIMIT) {
      return respond(
        502,
        { 'content-type': 'text/plain; charset=utf-8' },
        new TextEncoder().encode('响应太大,预览隧道只适合 dev server'),
      );
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    respond(res.status, headers, body);
  } catch (e) {
    respond(
      502,
      { 'content-type': 'text/plain; charset=utf-8' },
      new TextEncoder().encode(`本机 ${msg.port} 端口访问失败:${e instanceof Error ? e.message : e}`),
    );
  }
}

function up(msg: CliToRelay): void {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

connect();
console.log(`tether agent 启动,设备 ${DEVICE_NAME}(${DEVICE_ID})`);
