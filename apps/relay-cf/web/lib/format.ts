/** Plain formatting helpers — no DOM, no framework. */

/** Keep the tail of a long path; that is the part that identifies it. */
export const shortPath = (p: string): string => (p.length > 34 ? '…' + p.slice(-32) : p);

/** Coarse relative time: 1s / 5m / 3h / 2d. */
export function ago(ts: number): string {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}
