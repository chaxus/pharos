/**
 * Owner interruption budget — which events may ring the phone, and when.
 *
 * Aligned with huacnlee/noop `app/notify.ts`: a short allow-list of kinds, optional
 * quiet hours, and urgent decisions that pierce quiet. Pure so the same rules can
 * later run on a Worker for Web Push; today the console uses them for the
 * Notification API and the Settings surface.
 */

export const NOTIFY_KINDS = ['decision', 'approval', 'result'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

export type QuietHours = { start: string; end: string } | null;

export interface NotifyPrefs {
  kinds: Record<NotifyKind, boolean>;
  quietHours: QuietHours;
  /** IANA zone for quiet-hours checks; empty → UTC. */
  tz: string;
}

export const DEFAULT_NOTIFY_PREFS: NotifyPrefs = {
  kinds: { decision: true, approval: true, result: false },
  quietHours: null,
  tz: '',
};

export const QUIET_PRESETS: ReadonlyArray<{ id: string; labelKey: string; range: QuietHours }> = [
  { id: 'off', labelKey: 'settings.quietOff', range: null },
  { id: '22-08', labelKey: 'settings.quiet2208', range: { start: '22:00', end: '08:00' } },
  { id: '23-07', labelKey: 'settings.quiet2307', range: { start: '23:00', end: '07:00' } },
  { id: '00-09', labelKey: 'settings.quiet0009', range: { start: '00:00', end: '09:00' } },
];

const STORAGE_KEY = 'agents-notify-prefs';

/** Is `now` inside quiet hours in `tz`? Crosses midnight when start > end. */
export function inQuiet(range: QuietHours, tz: string, now = new Date()): boolean {
  if (!range) return false;
  const text = `${range.start}-${range.end}`;
  const m = text.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) return false;
  let hm: string;
  try {
    hm = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz || 'UTC',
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
  return a <= b ? t >= a && t < b : t >= a || t < b;
}

export type NotifyEvent = {
  kind: NotifyKind;
  text: string;
  /** Urgent decisions pierce quiet hours (noop). */
  urgent?: boolean;
};

/** Title/body for a phone notification, or null when prefs say stay quiet. */
export function notificationFor(
  ev: NotifyEvent,
  prefs: NotifyPrefs,
  titles: Record<NotifyKind, string>,
  now = new Date(),
): { title: string; body: string } | null {
  if (prefs.kinds[ev.kind] === false) return null;
  if (inQuiet(prefs.quietHours, prefs.tz, now) && !(ev.kind === 'decision' && ev.urgent)) {
    return null;
  }
  const body = ev.text.replace(/\s+/g, ' ').trim();
  return {
    title: titles[ev.kind],
    body: body.length > 140 ? `${body.slice(0, 139)}…` : body,
  };
}

/** Resolve the browser's IANA zone; falls back to UTC when Intl is unavailable. */
export function systemTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function loadNotifyPrefs(): NotifyPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_NOTIFY_PREFS,
        kinds: { ...DEFAULT_NOTIFY_PREFS.kinds },
        tz: systemTimeZone(),
      };
    }
    const parsed = JSON.parse(raw) as Partial<NotifyPrefs>;
    const tz = typeof parsed.tz === 'string' && parsed.tz ? parsed.tz : systemTimeZone();
    return {
      kinds: { ...DEFAULT_NOTIFY_PREFS.kinds, ...parsed.kinds },
      quietHours: parsed.quietHours === undefined ? null : parsed.quietHours,
      tz,
    };
  } catch {
    return {
      ...DEFAULT_NOTIFY_PREFS,
      kinds: { ...DEFAULT_NOTIFY_PREFS.kinds },
      tz: systemTimeZone(),
    };
  }
}

export function saveNotifyPrefs(prefs: NotifyPrefs): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
}

/** Same quiet/kind rules as in-tab notifications — used by the Worker for Web Push. */
export function shouldDeliverPush(
  kind: NotifyKind,
  prefs: Pick<NotifyPrefs, 'kinds' | 'quietHours' | 'tz'>,
  opts?: { urgent?: boolean; now?: Date },
): boolean {
  if (prefs.kinds[kind] === false) return false;
  if (inQuiet(prefs.quietHours, prefs.tz, opts?.now) && !(kind === 'decision' && opts?.urgent)) {
    return false;
  }
  return true;
}

/** Browser Notification when the tab is hidden — first layer before Web Push. */
export function ringIfHidden(title: string, body: string): void {
  if (typeof document === 'undefined' || typeof Notification === 'undefined') return;
  if (!document.hidden) return;
  if (Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, silent: false });
    void n;
  } catch {
    /* ignore — some browsers reject from insecure contexts */
  }
}
