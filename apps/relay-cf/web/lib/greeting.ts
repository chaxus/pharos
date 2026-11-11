/** Time-of-day greeting for the board empty state (noop `greeting()`). */
export type DayPart = 'late' | 'morning' | 'afternoon' | 'evening';

export function dayPart(now = new Date()): DayPart {
  const h = now.getHours();
  if (h < 5) return 'late';
  if (h < 12) return 'morning';
  if (h < 18) return 'afternoon';
  return 'evening';
}
