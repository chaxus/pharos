/**
 * Composer bare-option routing — noop lets the owner type `A` or `1,3` instead of
 * tapping the card. Match against the same letter/number keys the fleet judge uses.
 */
import { optionKey } from '../session-derive.ts';

/**
 * If `text` is a bare choice key (or matches an option's key), return that option
 * string so the wire still carries the full option. Otherwise null — send as chat.
 */
export function matchChoiceInput(text: string, options: readonly string[]): string | null {
  const trimmed = text.trim();
  if (!trimmed || !options.length) return null;
  // Exact full-string match first (owner pasted the option, spaces and all).
  const hit = options.find((o) => o.trim() === trimmed);
  if (hit) return hit;
  // Free-text escape: a letter key plus more words is instructions, not a pick.
  if (/\s/.test(trimmed) && !/^\d+(\s*[,，]\s*\d+)*$/.test(trimmed)) return null;
  const key = optionKey(trimmed);
  if (!key) return null;
  for (const opt of options) {
    if (optionKey(opt) === key) return opt;
  }
  return null;
}
