/**
 * Minimal vNext client helpers for the Phase-0/1 console shell.
 */

export type VNextRole = "device" | "client";

/** Must match apps/host-mac session_loop until rooms carry a real session id. */
export const SESSION_ID = "live";

export function vnextWsUrl(origin: string, role: VNextRole, token?: string): string {
  const trimmed = origin.trim().replace(/\/$/, "");
  const base = new URL(trimmed.includes("://") ? trimmed : `https://${trimmed}`);
  if (base.protocol === "https:") base.protocol = "wss:";
  else if (base.protocol === "http:") base.protocol = "ws:";
  if (base.pathname === "/" || base.pathname === "") base.pathname = "/vnext/ws";
  else if (!base.pathname.endsWith("/vnext/ws")) {
    base.pathname = `${base.pathname.replace(/\/$/, "")}/vnext/ws`;
  }
  base.search = "";
  base.searchParams.set("role", role);
  if (token && token.trim()) base.searchParams.set("token", token.trim());
  else base.searchParams.set("room", "echo");
  return base.toString();
}

/** POST /api/login so the browser WebSocket can authenticate via cookie. */
export async function loginWithKey(origin: string, key: string): Promise<void> {
  const base = origin.trim().replace(/\/$/, "");
  const res = await fetch(`${base}/api/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ key }),
  });
  if (!res.ok) throw new Error(`login failed (${res.status})`);
}

export function openVnextClient(opts: {
  origin: string;
  token?: string;
  onMessage: (text: string) => void;
  onOpen?: () => void;
  onClose?: () => void;
  onError?: (err: string) => void;
}): WebSocket {
  if (typeof WebSocket === "undefined") {
    throw new Error("WebSocket is not available on this nsh target yet");
  }
  const ws = new WebSocket(vnextWsUrl(opts.origin, "client", opts.token));
  ws.addEventListener("open", () => opts.onOpen?.());
  ws.addEventListener("message", (ev) => {
    const data = (ev as { data?: unknown }).data;
    opts.onMessage(typeof data === "string" ? data : String(data ?? ""));
  });
  ws.addEventListener("close", () => opts.onClose?.());
  ws.addEventListener("error", () => opts.onError?.("socket error"));
  return ws;
}

export type VNextFrame = { v: number; type: string; payload: unknown };

export function parseVnextFrame(text: string): VNextFrame | null {
  try {
    const v = JSON.parse(text) as unknown;
    if (!v || typeof v !== "object") return null;
    const o = v as Record<string, unknown>;
    if (o.v !== 1 || typeof o.type !== "string" || !("payload" in o)) return null;
    return { v: 1, type: o.type, payload: o.payload };
  } catch {
    return null;
  }
}

export function sessionEnqueue(sessionId: string, prompt: string) {
  return { v: 1 as const, type: "session.enqueue" as const, payload: { sessionId, prompt } };
}

export function sessionDecide(sessionId: string, requestId: string, allow: boolean) {
  return {
    v: 1 as const,
    type: "session.decide" as const,
    payload: { sessionId, requestId, allow },
  };
}

export function sessionStop(sessionId: string) {
  return { v: 1 as const, type: "session.stop" as const, payload: { sessionId } };
}

/** Phase 1 hello: plaintext (`e2e: false`) until the E2E control plane lands. */
export function clientHello(e2e = false) {
  return {
    v: 1 as const,
    type: "vnext.hello" as const,
    payload: {
      role: "client" as const,
      e2e,
      features: ["session.enqueue", "session.decide", "session.stop", "media.request"],
    },
  };
}

export function mediaRequest(sessionId: string) {
  return { v: 1 as const, type: "media.request" as const, payload: { sessionId } };
}

/** One-line summary of a SessionEvent-shaped object for the log pane. */
export function formatSessionFrame(event: Record<string, unknown> | undefined): string {
  if (!event || typeof event.kind !== "string") return "← session.event";
  switch (event.kind) {
    case "user":
      return `you · ${String(event.text ?? "")}`;
    case "text":
      return `agent · ${String(event.text ?? "")}`;
    case "thinking":
      return `think · ${String(event.text ?? "")}`;
    case "tool":
      return `tool · ${String(event.tool ?? "")} ${String(event.summary ?? "")}`.trim();
    case "toolResult":
      return `tool✓ · ${String(event.output ?? "").slice(0, 120)}`;
    case "permission": {
      const req = event.req as { tool?: string; summary?: string } | undefined;
      return `ask · ${String(req?.tool ?? "tool")} ${String(req?.summary ?? "")}`.trim();
    }
    case "decision":
      return `decided · ${event.allow ? "allow" : "deny"}`;
    case "status":
      return `status · ${String(event.status ?? "")}${event.detail ? ` ${event.detail}` : ""}`;
    case "result":
      return `done · ${event.ok ? "ok" : "fail"} ${String(event.summary ?? "")}`.trim();
    case "plan":
      return "plan · updated";
    case "usage":
      return "usage · turn";
    default:
      return `← ${event.kind}`;
  }
}
