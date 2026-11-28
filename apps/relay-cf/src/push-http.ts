/**
 * Hub HTTP handlers for Web Push (Worker forwards /api/push/* here).
 */
import type { HubStorage } from './storage.ts';
import type { Env } from './env.ts';
import { removeSubscription, saveSubscription, vapidPublicKey } from './push.ts';

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export type PushHttpDeps = {
  store: HubStorage;
  env: Env;
  /** Forward a choice/permission answer to the device CLI. */
  forwardAnswer: (msg: {
    kind: 'choice' | 'perm';
    deviceId: string;
    sessionId: string;
    choiceId?: string;
    requestId?: string;
    answer?: string;
    allow?: boolean;
  }) => boolean;
};

export async function handlePushHttp(request: Request, deps: PushHttpDeps): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/push/, '') || '/';

  if (path === '/vapid' && request.method === 'GET') {
    const key = vapidPublicKey(deps.env);
    if (!key) return json({ publicKey: null, configured: false });
    return json({ publicKey: key, configured: true });
  }

  if (path === '/subscribe' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as {
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
      prefs?: unknown;
    } | null;
    const endpoint = body?.endpoint?.trim();
    const p256dh = body?.keys?.p256dh?.trim();
    const auth = body?.keys?.auth?.trim();
    if (!endpoint || !p256dh || !auth) return json({ error: 'invalid subscription' }, 400);
    try {
      saveSubscription(deps.store, {
        endpoint,
        p256dh,
        auth,
        createdAt: Date.now(),
        prefsJson: body?.prefs != null ? JSON.stringify(body.prefs) : '',
      });
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : 'invalid subscription' }, 400);
    }
    return json({ ok: true });
  }

  if (path === '/unsubscribe' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as { endpoint?: string } | null;
    if (!body?.endpoint) return json({ error: 'endpoint required' }, 400);
    removeSubscription(deps.store, body.endpoint);
    return json({ ok: true });
  }

  if (path === '/answer' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as {
      deviceId?: string;
      sessionId?: string;
      choiceId?: string;
      requestId?: string;
      answer?: string;
      allow?: boolean;
    } | null;
    if (!body?.deviceId || !body?.sessionId) return json({ error: 'deviceId and sessionId required' }, 400);
    if (body.choiceId && body.answer != null) {
      const ok = deps.forwardAnswer({
        kind: 'choice',
        deviceId: body.deviceId,
        sessionId: body.sessionId,
        choiceId: body.choiceId,
        answer: body.answer,
      });
      return ok ? json({ ok: true }) : json({ error: 'device offline' }, 503);
    }
    if (body.requestId && typeof body.allow === 'boolean') {
      const ok = deps.forwardAnswer({
        kind: 'perm',
        deviceId: body.deviceId,
        sessionId: body.sessionId,
        requestId: body.requestId,
        allow: body.allow,
      });
      return ok ? json({ ok: true }) : json({ error: 'device offline' }, 503);
    }
    return json({ error: 'choiceId+answer or requestId+allow required' }, 400);
  }

  return json({ error: 'not found' }, 404);
}
