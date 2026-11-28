/**
 * Web Push subscriptions + encrypted delivery + answer-from-notification.
 *
 * Delivery needs VAPID keys (`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`). Without
 * them, subscribe still works and `/api/push/answer` works; the hub records
 * intent and skips the network send. Browser Notification covers the in-tab case.
 */
import type { HubStorage } from './storage.ts';
import type { Env } from './env.ts';
import { isPushEndpoint, sendWebPush, type VapidKeys } from './webpush.ts';

export type PushSubscriptionRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: number;
  /** JSON NotifyPrefs blob from the browser (kinds / quietHours / tz). */
  prefsJson?: string;
};

export type PushNotifyPrefs = {
  kinds: { decision: boolean; approval: boolean; result: boolean };
  quietHours: { start: string; end: string } | null;
  tz: string;
};

/** Worker-side quiet/kind gate — mirrors web/lib/notify-prefs.shouldDeliverPush. */
export function allowPushForPrefs(
  kind: 'decision' | 'approval',
  prefs: PushNotifyPrefs | null,
  now = new Date(),
): boolean {
  if (!prefs) return true;
  if (prefs.kinds[kind] === false) return false;
  const range = prefs.quietHours;
  if (!range) return true;
  const text = `${range.start}-${range.end}`;
  const m = text.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) return true;
  let hm: string;
  try {
    hm = new Intl.DateTimeFormat('en-GB', {
      timeZone: prefs.tz || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(now);
  } catch {
    hm = now.toISOString().slice(11, 16);
  }
  const [h, mi] = hm.split(':').map(Number);
  const t = h! * 60 + mi!;
  const a = Number(m[1]) * 60 + Number(m[2]);
  const b = Number(m[3]) * 60 + Number(m[4]);
  const quiet = a <= b ? t >= a && t < b : t >= a || t < b;
  return !quiet;
}

export function parsePushPrefs(raw: string | undefined): PushNotifyPrefs | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PushNotifyPrefs>;
    return {
      kinds: {
        decision: parsed.kinds?.decision !== false,
        approval: parsed.kinds?.approval !== false,
        result: parsed.kinds?.result === true,
      },
      quietHours: parsed.quietHours ?? null,
      tz: typeof parsed.tz === 'string' ? parsed.tz : 'UTC',
    };
  } catch {
    return null;
  }
}

export type PushPayload = {
  title: string;
  body: string;
  kind?: 'decision' | 'approval';
  sessionId?: string;
  deviceId?: string;
  choiceId?: string;
  requestId?: string;
  options?: string[];
};

/** Persist a browser PushSubscription JSON. */
export function saveSubscription(store: HubStorage, sub: PushSubscriptionRow): void {
  if (!isPushEndpoint(sub.endpoint)) {
    throw new Error('endpoint host is not a known push service');
  }
  store.upsertPushSubscription(sub);
}

export function listSubscriptions(store: HubStorage): PushSubscriptionRow[] {
  return store.listPushSubscriptions();
}

export function removeSubscription(store: HubStorage, endpoint: string): void {
  store.deletePushSubscription(endpoint);
}

export function vapidPublicKey(env: Env): string | null {
  const k = env.VAPID_PUBLIC_KEY?.trim();
  return k || null;
}

function vapidFromEnv(env: Env): VapidKeys | null {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  const subject =
    env.VAPID_SUBJECT?.trim() ||
    (env.PUBLIC_SITE_URL?.trim() ? `mailto:push@${new URL(env.PUBLIC_SITE_URL).hostname}` : 'mailto:agents@localhost');
  return { publicKey, privateKey, subject };
}

/** Build a notification payload for a parked choice/approval. */
export function payloadForWaiting(input: {
  kind: 'decision' | 'approval';
  text: string;
  sessionId: string;
  deviceId: string;
  choiceId?: string;
  requestId?: string;
  options?: string[];
}): PushPayload {
  const title = input.kind === 'decision' ? 'Needs your call' : 'Needs approval';
  const body = input.text.replace(/\s+/g, ' ').trim();
  return {
    title,
    body: body.length > 140 ? `${body.slice(0, 139)}…` : body,
    kind: input.kind,
    sessionId: input.sessionId,
    deviceId: input.deviceId,
    ...(input.choiceId ? { choiceId: input.choiceId } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.options ? { options: input.options.slice(0, 2) } : {}),
  };
}

/**
 * Fan out an encrypted push to stored subscriptions. Drops 404/410 endpoints.
 * Without VAPID this is a no-op that still reports how many would be targeted.
 */
export async function deliverPush(
  store: HubStorage,
  env: Env,
  payload: PushPayload,
): Promise<{ targeted: number; sent: number; removed: number }> {
  const subs = listSubscriptions(store);
  if (!subs.length) return { targeted: 0, sent: 0, removed: 0 };
  const vapid = vapidFromEnv(env);
  if (!vapid) {
    console.info(`push: ${subs.length} subscription(s) stored; set VAPID_* secrets to deliver`);
    return { targeted: subs.length, sent: 0, removed: 0 };
  }

  const body = JSON.stringify(payload);
  let sent = 0;
  let removed = 0;
  const kind = payload.kind ?? (payload.choiceId ? 'decision' : 'approval');
  for (const sub of subs) {
    const prefs = parsePushPrefs(sub.prefsJson);
    if (!allowPushForPrefs(kind, prefs)) continue;
    try {
      const res = await sendWebPush(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        body,
        vapid,
        { ttl: 86_400, urgency: 'high', topic: payload.choiceId?.slice(0, 32) ?? payload.requestId?.slice(0, 32) },
      );
      await res.body?.cancel();
      if (res.status === 404 || res.status === 410) {
        removeSubscription(store, sub.endpoint);
        removed++;
        continue;
      }
      if (res.status >= 200 && res.status < 300) sent++;
      else console.info(`push: ${new URL(sub.endpoint).host} → ${res.status}`);
    } catch (e) {
      console.info(`push: send failed: ${e instanceof Error ? e.message : e}`);
    }
  }
  return { targeted: subs.length, sent, removed };
}
