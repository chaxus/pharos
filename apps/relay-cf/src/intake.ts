/**
 * Authenticated external task intake (`POST /api/intake`).
 *
 * Bridges external triggers (GitHub Actions / Issue webhooks, Linear, Slack, Telegram,
 * cron scripts) directly into an account's Hub DO. Dispatches a standard `task.new`
 * frame to an online device (defaulting to `worktree: true` and `goal: true`) while
 * preserving the repository invariants:
 *   - Requires an authenticated session / key (`AGENTS_KEY` or `phk_…`).
 *   - Never invents a default harness: the caller must name one explicitly.
 */
import type { DeviceSummary, RelayToCli, SessionEvent } from '@alixex/agents-protocol';
import type { Env } from './env.ts';
import { OWNER, safeEqual, currentUser } from './auth.ts';
import { identifyAccountKey } from './accounts.ts';
import type { HubStorage } from './storage.ts';
import { handlePushHttp, type PushHttpDeps } from './push-http.ts';

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export interface IntakeDeps {
  store: HubStorage;
  snapshot: () => DeviceSummary[];
  cliSocket: (deviceId: string) => WebSocket | null | undefined;
  sendCli: (ws: WebSocket, msg: RelayToCli) => void;
  recordEvent: (deviceId: string, sessionId: string, cwd: string, event: SessionEvent) => void;
}

interface IntakeBody {
  prompt?: string;
  title?: string;
  source?: string;
  url?: string;
  deviceId?: string;
  cwd?: string;
  harness?: string;
  profile?: string;
  model?: string;
  goal?: boolean;
  worktree?: boolean;
}

/**
 * Resolve the authenticated tenant for `/api/intake`: accepts either a signed browser/app
 * session (`currentUser`) or a direct `Authorization: Bearer <AGENTS_KEY | phk_…>` for
 * headless webhooks (GitHub Actions, Linear, Slack, Telegram, cron).
 */
export async function resolveIntakeUser(request: Request, env: Env): Promise<string | null> {
  const sessionUser = await currentUser(request, env);
  if (sessionUser) return sessionUser;
  const auth = request.headers.get('authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;
  if (safeEqual(token, env.AGENTS_KEY)) return OWNER;
  if (token.startsWith('phk_')) return (await identifyAccountKey(env, token))?.userId ?? null;
  return null;
}

export interface HubHttpDeps extends IntakeDeps {
  env: Env;
  forwardAnswer: PushHttpDeps['forwardAnswer'];
}

export function handleHubHttp(request: Request, deps: HubHttpDeps): Promise<Response> {
  if (new URL(request.url).pathname === '/api/intake') return handleIntakeHttp(request, deps);
  return handlePushHttp(request, deps);
}

export async function handleIntakeHttp(request: Request, deps: IntakeDeps): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const body = (await request.json().catch(() => null)) as IntakeBody | null;
  const rawPrompt = body?.prompt?.trim();
  if (!rawPrompt) return json({ error: 'prompt is required' }, 400);
  const harness = body?.harness?.trim();
  if (!harness) {
    return json({ error: 'harness is required — there is no silent default harness' }, 400);
  }

  const devices = deps.snapshot();
  const target = body?.deviceId?.trim()
    ? devices.find((d) => d.id === body.deviceId?.trim() && d.online)
    : devices.find((d) => d.online);
  if (!target) {
    return json({ error: body?.deviceId ? 'target device is offline' : 'no online device available' }, 503);
  }
  const cli = deps.cliSocket(target.id);
  if (!cli) return json({ error: 'device offline' }, 503);

  const cwd = body?.cwd?.trim() || target.projects?.[0]?.trim();
  if (!cwd) {
    return json({ error: 'cwd is required when target device has no configured projects' }, 400);
  }

  const headerParts: string[] = [];
  if (body?.source?.trim() || body?.title?.trim()) {
    const tag = body?.source?.trim() ? `[${body.source.trim()}] ` : '';
    headerParts.push(`${tag}${body?.title?.trim() || ''}`.trim());
  }
  if (body?.url?.trim()) headerParts.push(`Ref: ${body.url.trim()}`);
  const fullPrompt = headerParts.length > 0 ? `${headerParts.join('\n')}\n\n${rawPrompt}` : rawPrompt;
  const sessionTitle = (body?.title?.trim() || rawPrompt).slice(0, 80);
  const sessionId = crypto.randomUUID();
  const goal = body?.goal !== false;
  const worktree = body?.worktree !== false;

  deps.store.createSession(sessionId, target.id, cwd, sessionTitle, body?.profile, harness);
  deps.sendCli(cli, {
    t: 'task.new',
    sessionId,
    cwd,
    prompt: fullPrompt,
    harness,
    ...(body?.profile ? { profile: body.profile } : {}),
    ...(body?.model ? { model: body.model } : {}),
    ...(goal ? { goal: true } : {}),
    ...(worktree ? { worktree: true } : {}),
  });
  deps.recordEvent(target.id, sessionId, cwd, { kind: 'user', text: fullPrompt, ts: Date.now() });

  return json({ ok: true, sessionId, deviceId: target.id, cwd, harness, goal, worktree }, 202);
}
