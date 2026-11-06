/**
 * Worker-side gate for `/vnext/ws` — auth here, fan-out inside the DO.
 *
 * Device role: `x-agents-key` header (never the query string).
 * Client role: same header **or** a signed-in session cookie (browser WebSocket cannot set
 * custom headers, so the console logs in via `/api/login` first — same as `/ws?role=web`).
 *
 * Room selection:
 *   - `token=` → DO id = first 32 hex chars of SHA-256(token) (pairing)
 *   - else `room=` (default `echo`) for the Phase-0 spike
 */
import type { Env } from '../env.ts';
import { currentUser, safeEqual } from '../auth.ts';

function deny(): Response {
  return new Response('unauthorized', { status: 401 });
}

async function roomFromToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (const b of bytes) hex += b.toString(16).padStart(2, '0');
  return hex.slice(0, 32);
}

export async function vnextWs(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.headers.get('Upgrade') !== 'websocket') {
    return new Response('expected websocket', { status: 426 });
  }

  const role = url.searchParams.get('role');
  if (role !== 'device' && role !== 'client') {
    return new Response('role must be device or client', { status: 400 });
  }

  const keyOk = safeEqual(request.headers.get('x-agents-key') ?? '', env.AGENTS_KEY);
  if (role === 'device') {
    if (!keyOk) return deny();
  } else if (!keyOk) {
    const user = await currentUser(request, env);
    if (!user) return deny();
  }

  const token = url.searchParams.get('token')?.trim();
  let room: string;
  if (token) {
    if (token.length < 8 || token.length > 256) {
      return new Response('invalid token', { status: 400 });
    }
    room = await roomFromToken(token);
  } else {
    room = url.searchParams.get('room')?.trim() || 'echo';
    if (!/^[a-zA-Z0-9:_-]{1,128}$/.test(room)) {
      return new Response('invalid room', { status: 400 });
    }
  }

  const headers = new Headers(request.headers);
  headers.delete('x-agents-key');
  headers.set('x-agents-vnext-role', role);

  const id = env.VNEXT_ECHO.idFromName(room);
  const stub = env.VNEXT_ECHO.get(id);
  return stub.fetch(new Request(request.url, { headers }));
}
