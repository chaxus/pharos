/**
 * Relative time and string shortening. No DOM, no framework.
 *
 * These are `formatRelative` and `truncate` from ranuts, inlined with the **same
 * signatures** because the published `ranuts@0.4.0-alpha.1` predates them. Once
 * `0.4.0-alpha.2` ships this whole file collapses to one line:
 *
 *   export { formatRelative, truncate } from 'ranuts/utils';
 *
 * Keep the behaviour identical until then — every call site is already written
 * against the final API.
 */

const RELATIVE_UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31_557_600_000],
  ['month', 2_629_800_000],
  ['week', 604_800_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
  ['second', 1000],
];

const COMPACT_UNITS: Record<string, string> = {
  year: 'y',
  quarter: 'q',
  month: 'mo',
  week: 'w',
  day: 'd',
  hour: 'h',
  minute: 'm',
  second: 's',
};

export type RelativeStyle = 'long' | 'short' | 'narrow' | 'compact';

export interface FormatRelativeOptions {
  now?: number | string | Date;
  locale?: string | string[];
  style?: RelativeStyle;
  numeric?: 'always' | 'auto';
}

const formatters = new Map<string, Intl.RelativeTimeFormat>();

/**
 * Describe a moment relative to another — "3 days ago", "in 2 hours". Localization comes
 * from `Intl.RelativeTimeFormat`; this only decides which unit to express the gap in.
 *
 * `compact` is a magnitude with no direction (`5m` either way), for the dense timestamps
 * beside list rows.
 */
export const formatRelative = (value: number | string | Date, options: FormatRelativeOptions = {}): string => {
  const { now, locale, style = 'long', numeric = 'auto' } = options;
  const target = new Date(value).getTime();
  const base = now === undefined ? Date.now() : new Date(now).getTime();
  if (Number.isNaN(target) || Number.isNaN(base)) return '';

  const diff = target - base;
  const magnitude = Math.abs(diff);
  let index = RELATIVE_UNITS.findIndex(([, ms]) => magnitude >= ms);
  if (index === -1) index = RELATIVE_UNITS.length - 1;

  // Round the magnitude and reapply the sign: Math.round(-1.5) is -1, which would make
  // 90 minutes ago read "1 hour ago" while 90 minutes ahead read "in 2 hours".
  const sign = diff < 0 ? -1 : 1;
  let [unit, unitMs] = RELATIVE_UNITS[index];
  let count = sign * Math.round(magnitude / unitMs);
  if (index > 0 && Math.abs(count) * unitMs >= RELATIVE_UNITS[index - 1][1]) {
    [unit, unitMs] = RELATIVE_UNITS[index - 1];
    count = sign * Math.round(magnitude / unitMs);
  }

  if (style === 'compact') return `${Math.abs(count)}${COMPACT_UNITS[unit] ?? ''}`;

  const key = `${String(locale)}|${style}|${numeric}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.RelativeTimeFormat(locale, { style, numeric });
    formatters.set(key, formatter);
  }
  return formatter.format(count, unit);
};

export type TruncatePosition = 'end' | 'start' | 'middle';

export interface TruncateOptions {
  length: number;
  position?: TruncatePosition;
  ellipsis?: string;
}

/**
 * Shorten a string, marking the cut with an ellipsis.
 *
 * `position: 'start'` keeps the tail, which is what a path wants: `/Users/me/…` is the
 * part the reader already knows, `…/src/index.ts` is the part they need.
 */
export const truncate = (value: string, options: TruncateOptions | number): string => {
  const { length, position = 'end', ellipsis = '…' } = typeof options === 'number' ? { length: options } : options;
  if (!value || value.length <= length) return value;
  if (length <= ellipsis.length) return ellipsis.slice(0, Math.max(0, length));

  const budget = length - ellipsis.length;
  if (position === 'start') return ellipsis + value.slice(value.length - budget);
  if (position === 'middle') {
    const head = Math.ceil(budget / 2);
    return value.slice(0, head) + ellipsis + value.slice(value.length - (budget - head));
  }
  return value.slice(0, budget) + ellipsis;
};
