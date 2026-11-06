/**
 * Phase-0 vNext Durable Object: authenticated WebSocket hibernation echo.
 *
 * Device and client sockets join one DO (id chosen by the Worker). Text frames from either
 * side fan out to every other live socket on that DO. Hibernation keeps idle pairs cheap —
 * the same constraint the product relay must honour before media lands.
 */
import { DurableObject } from 'cloudflare:workers';

export type VNextRole = 'device' | 'client';

type Attachment = { role: VNextRole };

export class VNextEcho extends DurableObject {
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 });
    }
    const role = request.headers.get('x-agents-vnext-role');
    if (role !== 'device' && role !== 'client') {
      return new Response('role required', { status: 400 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ role } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    if (typeof raw !== 'string') return;
    for (const peer of this.ctx.getWebSockets()) {
      if (peer === ws) continue;
      try {
        peer.send(raw);
      } catch {
        // Peer already closing; hibernation will drop it.
      }
    }
  }
}
