/** Browser helpers for Web Push subscribe against /api/push/*. */
import { loadNotifyPrefs } from './notify-prefs.ts';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function fetchVapidPublicKey(): Promise<string | null> {
  const res = await fetch('/api/push/vapid', { credentials: 'include' });
  if (!res.ok) return null;
  const body = (await res.json()) as { publicKey?: string | null };
  return body.publicKey ?? null;
}

export async function subscribeWebPush(): Promise<'ok' | 'unsupported' | 'denied' | 'no-vapid' | 'error'> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';
  const key = await fetchVapidPublicKey();
  if (!key) return 'no-vapid';
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key) as BufferSource,
    });
    const json = sub.toJSON();
    const prefs = loadNotifyPrefs();
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...json, prefs }),
    });
    return res.ok ? 'ok' : 'error';
  } catch {
    return 'error';
  }
}
