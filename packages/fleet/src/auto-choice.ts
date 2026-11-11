/**
 * Whether a parked choice card may be answered without waking the owner.
 *
 * Aligned with noop's split:
 * - Hard-gate cards (irreversible Bash) stay interactive — override is an
 *   explicit owner tap on that card, not something the judge invents.
 * - Business / menu / proposals cards may follow the recommendation once
 *   autonomy leaves onboarding (`judgeMayDecide`).
 */
import { judgeMayDecide } from './autonomy.ts';
import { isGatedBash, type GatesConfig } from './gates.ts';
import type { FleetConfig } from './types.ts';

export type ChoiceKind = 'gate' | 'business';

export type AutoChoiceRequest = {
  question: string;
  summary?: string;
  recommendation?: string;
  options?: string[];
};

/** Gate cards carry the blocked Bash line in `summary`. */
export function classifyChoice(req: AutoChoiceRequest, gates: GatesConfig = {}): ChoiceKind {
  if (req.summary && isGatedBash(req.summary, gates, false)) return 'gate';
  return 'business';
}

/**
 * Return the answer text to apply immediately, or null to wait for the owner.
 * Never auto-answers gate cards — that path is the phone tapping A/B.
 */
export function maybeAutoAnswer(cfg: FleetConfig, req: AutoChoiceRequest, opts?: { agent?: string }): string | null {
  const rec = req.recommendation?.trim();
  if (!rec) return null;
  if (classifyChoice(req, cfg.gates) === 'gate') return null;
  if (!judgeMayDecide(cfg, opts?.agent)) return null;
  if (cfg.judge?.enabled === false) return null;
  return rec;
}
