/**
 * Web Push subscriptions + answer-from-notification.
 *
 * Delivery of encrypted payloads needs VAPID keys (`VAPID_PUBLIC_KEY` /
 * `VAPID_PRIVATE_KEY`). Until those are set, subscribe still works and the
 * service worker can answer via `/api/push/answer`; the hub records intent and
 * skips the network send. Browser Notification (tab background) covers the
 * in-session case from the console prefs.
 */
import type { HubStorage } from './storage.ts';
import type { Env } from './env.ts';

export type PushSubscriptionRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
  createdAt: number;
};

export type PushPayload = {
  title: string;
  body: string;
  sessionId?: string;
  deviceId?: string;
  choiceId?: string;
  requestId?: string;
  options?: string[];
};

/** Persist a browser PushSubscription JSON. */
export function saveSubscription(store: HubStorage, sub: PushSubscriptionRow): void {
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
    sessionId: input.sessionId,
    deviceId: input.deviceId,
    ...(input.choiceId ? { choiceId: input.choiceId } : {}),
    ...(input.requestId ? { requestId: input.requestId } : {}),
    ...(input.options ? { options: input.options.slice(0, 2) } : {}),
  };
}

/**
 * Fan out to stored subscriptions. Without VAPID private key this is a no-op
 * that still returns how many would have been targeted (for tests / logs).
 */
export async function deliverPush(
  store: HubStorage,
  env: Env,
  _payload: PushPayload,
): Promise<{ targeted: number; sent: number }> {
  const subs = listSubscriptions(store);
  if (!subs.length) return { targeted: 0, sent: 0 };
  if (!env.VAPID_PUBLIC_KEY?.trim() || !env.VAPID_PRIVATE_KEY?.trim()) {
    console.info(`push: ${subs.length} subscription(s) stored; set VAPID_* secrets to deliver`);
    return { targeted: subs.length, sent: 0 };
  }
  // Full RFC8291 encryption is intentionally not vendored here yet — keys being
  // present is the deploy gate; delivery lands with a Worker-safe webpush helper.
  console.info(`push: VAPID configured, ${subs.length} sub(s); encrypted send pending helper`);
  return { targeted: subs.length, sent: 0 };
}
