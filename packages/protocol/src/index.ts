/**
 * tether 线协议 —— 网页 / 中转 / 设备 agent 三方之间所有 WebSocket 消息的单一事实来源。
 *
 * 拓扑：
 *   浏览器 (web)  <--WSS-->  中转 (relay)  <--WSS(出站)-->  设备 agent  <-->  本地 ttyd
 *
 * 中转按 deviceId 路由、按会话 sid 双向转发终端 I/O。
 * 约定：每一帧都是一个带 `t` 判别字段的 JSON 对象。
 *
 * 注意：中转有一个 Rust 实现（apps/relay-rs），其 serde 结构体镜像本文件。
 * 改协议时两边同步；本 TS 文件是单一事实来源。
 */

export const PROTOCOL_VERSION = 1;

/** 连接角色。web = 浏览器；agent = 设备上常驻、主动拨出。 */
export type Role = 'web' | 'agent';

/** 设备对外信息（发给网页选择用）。 */
export interface DeviceInfo {
  id: string;
  name: string;
  online: boolean;
}

// ── 网页 → 中转 ────────────────────────────────────────────────────────────
export type WebToRelay =
  // 身份在 **WS 握手时** 就由查询串里的 `?token=`（外部 IdP 签的 JWT）确定，
  // 中转本地 RS256 验签得 `sub`。所以帧里不再带任何凭据。
  // （浏览器给 WebSocket 设不了自定义 header，故只能走查询串；HTTP API 才用 Bearer。）
  | { t: 'web.hello'; v: number }
  | { t: 'pty.open'; deviceId: string; sid: string; cols: number; rows: number; session?: string; cwd?: string }
  | { t: 'pty.input'; sid: string; data: string }
  | { t: 'pty.resize'; sid: string; cols: number; rows: number }
  | { t: 'pty.close'; sid: string }
  | { t: 'ping' };

// ── 中转 → 网页 ────────────────────────────────────────────────────────────
export type RelayToWeb =
  | { t: 'web.ready'; devices: DeviceInfo[] }
  | { t: 'devices'; devices: DeviceInfo[] }
  | { t: 'pty.data'; sid: string; data: string }
  | { t: 'pty.exit'; sid: string; code: number }
  | { t: 'error'; sid?: string; message: string }
  | { t: 'pong' };

// ── 设备 agent → 中转 ──────────────────────────────────────────────────────
export type AgentToRelay =
  // token = 每台设备独立可吊销的 DEVICE_TOKEN；中转按它查库定 (userId, deviceId, name)，
  // 自报的 deviceId/name 仅作兼容、会被忽略。
  | { t: 'agent.hello'; deviceId: string; name: string; token: string; v: number }
  | { t: 'pty.data'; sid: string; data: string }
  | { t: 'pty.exit'; sid: string; code: number }
  | { t: 'pong' };

// ── 中转 → 设备 agent ──────────────────────────────────────────────────────
export type RelayToAgent =
  | { t: 'pty.open'; sid: string; cols: number; rows: number; session?: string; cwd?: string }
  | { t: 'pty.input'; sid: string; data: string }
  | { t: 'pty.resize'; sid: string; cols: number; rows: number }
  | { t: 'pty.close'; sid: string }
  | { t: 'ping' };

// v2 控制面协议(CF 转向,结构化会话/派活/批准/预览隧道),见 ./control.ts 与 changelog/2026-08-02-pivot-to-cloudflare。
export * from './control.ts';

/** 安全地把收到的字符串解析为某一方向的消息；失败返回 null。 */
export function parseMessage<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
