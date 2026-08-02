/**
 * tether 控制面协议(v2,CF 转向,见 changelog/2026-08-02-pivot-to-cloudflare)。
 *
 * 拓扑:
 *   浏览器 (web)  <--WSS-->  中转 (CF Worker + Durable Object)  <--WSS(出站)-->  设备 CLI (npx tether)
 *
 * 与 index.ts 的 pty 协议(v1)的关系:v1 面向终端字节流,本文件面向**结构化会话**
 * (Agent SDK 托管:消息流 / 权限请求 / 派活 / dev server HTTP 隧道)。
 * 本文件只被 TS 侧消费(Worker + CLI + 网页),没有 Rust 镜像。
 */

export const CONTROL_VERSION = 1;

export type SessionStatus = 'running' | 'waiting' | 'done' | 'error' | 'interrupted';

/** 权限请求:CLI 侧 canUseTool 回调挂起,等网页上的人拍板。 */
export interface PermissionRequest {
  requestId: string;
  tool: string;
  /** 人可读摘要:Bash 显示命令,文件类工具显示路径,其余显示 JSON 截断。 */
  summary: string;
}

/**
 * 会话内的一条事件。既是实时推送的单元,也是历史存储的单元
 * (中转按 seq 落库,网页断线重连后可完整回放)。
 */
export type SessionEvent =
  | { kind: 'user'; text: string; ts: number }
  | { kind: 'text'; text: string; ts: number }
  // id = SDK 的 tool_use_id,用来把结果配回它对应的那次调用
  | { kind: 'tool'; tool: string; summary: string; ts: number; id?: string }
  // 工具执行结果。output 已在设备侧截断(见 CLI 的 TOOL_RESULT_CAP),网页折叠展示
  | { kind: 'toolResult'; id?: string; ok: boolean; output: string; ts: number }
  | { kind: 'permission'; req: PermissionRequest; ts: number }
  | { kind: 'decision'; requestId: string; allow: boolean; ts: number }
  | { kind: 'status'; status: SessionStatus; detail?: string; ts: number }
  | { kind: 'result'; ok: boolean; summary: string; costUsd?: number; durationMs?: number; ts: number };

export interface SessionSummary {
  sessionId: string;
  deviceId: string;
  cwd: string;
  /** 首条 prompt 的截断,列表展示用。 */
  title: string;
  status: SessionStatus;
  updatedAt: number;
  /** 非空表示卡在这条权限请求上等人批准。 */
  pending: PermissionRequest | null;
}

export interface DeviceSummary {
  id: string;
  name: string;
  online: boolean;
  /** 设备自报的常用项目目录,网页派活时下拉选择。 */
  projects: string[];
  sessions: SessionSummary[];
}

// ── 设备 CLI → 中转 ────────────────────────────────────────────────────────
export type CliToRelay =
  | { t: 'cli.hello'; name: string; projects: string[]; v: number }
  | { t: 'sess.event'; sessionId: string; cwd: string; event: SessionEvent }
  | { t: 'http.res'; reqId: string; status: number; headers: Record<string, string>; bodyB64: string }
  | { t: 'pong' };

// ── 中转 → 设备 CLI ────────────────────────────────────────────────────────
export type RelayToCli =
  | { t: 'task.new'; sessionId: string; cwd: string; prompt: string }
  | { t: 'task.msg'; sessionId: string; prompt: string }
  | { t: 'task.stop'; sessionId: string }
  | { t: 'perm.decision'; sessionId: string; requestId: string; allow: boolean }
  | {
      t: 'http.req';
      reqId: string;
      port: number;
      method: string;
      path: string;
      headers: Record<string, string>;
      bodyB64?: string;
    }
  | { t: 'ping' };

// ── 网页 → 中转 ────────────────────────────────────────────────────────────
export type WebToRelayCtl =
  // sessionId 由网页生成(crypto.randomUUID):派活后无需等回包即可进入会话视图
  | { t: 'task.new'; sessionId: string; deviceId: string; cwd: string; prompt: string }
  | { t: 'task.msg'; deviceId: string; sessionId: string; prompt: string }
  | { t: 'task.stop'; deviceId: string; sessionId: string }
  | { t: 'perm.decision'; deviceId: string; sessionId: string; requestId: string; allow: boolean }
  | { t: 'sess.load'; sessionId: string }
  | { t: 'ping' };

// ── 中转 → 网页 ────────────────────────────────────────────────────────────
export type RelayToWebCtl =
  | { t: 'snapshot'; devices: DeviceSummary[] }
  | { t: 'sess.event'; deviceId: string; sessionId: string; cwd: string; event: SessionEvent }
  // truncated = 历史太长,只回了靠后的一段(早期事件被省略)
  | { t: 'sess.history'; sessionId: string; events: SessionEvent[]; truncated?: boolean }
  | { t: 'error'; message: string }
  | { t: 'pong' };
