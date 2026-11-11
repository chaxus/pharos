/**
 * Autonomy graduation proposals. Pure thresholds from the architect profile —
 * never mutates config; the owner must accept a decision card.
 */
import type { AutonomyLevel } from './types.ts';

export type GraduationInput = {
  current: AutonomyLevel;
  /** Shadow-judge accuracy in [0, 1], or null when unscored. */
  accuracy: number | null;
  samples: number;
  /** Fraction of owner answers that matched the agent's recommendation. */
  ownerAcceptRate: number | null;
  /** Per-agent proposal when set. */
  agent?: string;
  minSamples?: number;
  minAccuracy?: number;
  minOwnerAccept?: number;
};

export type GraduationProposal = {
  from: AutonomyLevel;
  to: AutonomyLevel;
  agent?: string;
  question: string;
  options: string[];
  recommendation: string;
  evidence: string;
};

export function nextLevel(current: AutonomyLevel): AutonomyLevel | null {
  if (current === 'onboarding') return 'assisted';
  if (current === 'assisted') return 'autonomous';
  return null;
}

/**
 * Whether evidence supports proposing a level bump. Global onboarding→assisted
 * uses the same numeric bar as per-agent; assisted→autonomous needs 2× samples.
 */
export function shouldProposeGraduation(input: GraduationInput): GraduationProposal | null {
  const to = nextLevel(input.current);
  if (!to) return null;
  const minSamples = input.minSamples ?? (input.current === 'assisted' ? 20 : 10);
  const minAccuracy = input.minAccuracy ?? 0.9;
  const minOwnerAccept = input.minOwnerAccept ?? 0.8;
  if (input.samples < minSamples) return null;
  if (input.accuracy == null || input.accuracy < minAccuracy) return null;
  if (input.ownerAcceptRate == null || input.ownerAcceptRate < minOwnerAccept) return null;

  const scope = input.agent ? `agent **${input.agent}**` : 'the fleet';
  const evidence =
    `${input.samples} samples, shadow accuracy ${input.accuracy}, ` +
    `owner accepted recommendation ${(input.ownerAcceptRate * 100).toFixed(0)}%` +
    (input.agent ? ` [${input.agent}]` : '');
  return {
    from: input.current,
    to,
    ...(input.agent ? { agent: input.agent } : {}),
    question: `Graduate ${scope} from ${input.current} → ${to}?`,
    options: [`A. Yes — set ${to}`, 'B. Stay'],
    recommendation: 'A',
    evidence,
  };
}

/** Owner accepted a graduation card (`A` / `yes` / the target level name). */
export function graduationAccepted(answer: string, to: AutonomyLevel): boolean {
  const a = answer.trim().toLowerCase();
  if (/^(a|yes|y|ok|graduate)\b/.test(a)) return true;
  return a === to || a.startsWith(`${to} `);
}
