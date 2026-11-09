/**
 * Graduated autonomy. Start conservative ("onboarding"): self-generated work
 * needs owner approval and the judge only shadows. Graduation is proposed by
 * the architect from metrics and decided by the owner.
 *
 * Ported from huacnlee/noop (MIT) `src/autonomy.ts`, adapted to this package's
 * types and Node-side style. Persistence stays outside — callers pass config
 * and proposed-task lists in.
 */
import type { AutonomyLevel, FleetConfig, ProposedTask } from './types.ts';

export type { AutonomyLevel };

/** Global level, optionally overridden per agent as trust is earned. */
export function level(cfg: FleetConfig, agent?: string): AutonomyLevel {
  const agents = cfg.autonomy?.agents;
  if (agent && agents?.[agent]) return agents[agent];
  return cfg.autonomy?.level ?? 'onboarding';
}

/**
 * Should a task from this source wait for owner approval?
 * Owner-created and already-approved work never does.
 */
export function needsApproval(cfg: FleetConfig, source: string): boolean {
  if (/^owner|^override|^approved|^decision/.test(source)) return false;
  const l = level(cfg);
  if (l === 'autonomous') return false;
  if (l === 'assisted') {
    return source.startsWith('followup') && cfg.autonomy?.assistedApproveFollowups === true;
  }

  // Read-only / auto routines only observe; whatever they want changed comes
  // back as follow-ups, which are still gated under onboarding.
  const routineName = source.match(/^routine:(.+)$/)?.[1];
  if (routineName && (cfg.autonomy?.autoRoutines ?? []).includes(routineName)) {
    return false;
  }

  // Onboarding: everything self-generated except hub housekeeping.
  return !/^idle|^routine:(evolve|triage-inbound|daily-report|learn)/.test(source);
}

/** Judge may only auto-decide outside onboarding. */
export function judgeMayDecide(cfg: FleetConfig, agent?: string): boolean {
  return level(cfg, agent) !== 'onboarding';
}

export type ProposalBatch = {
  id: string;
  itemIds: string[];
  question: string;
  lines: string[];
  /** Options suitable for a one-tap card: all / none / 1..n */
  options: string[];
  notifyText: string;
};

/**
 * Build a proposals batch from proposed tasks. Returns null when the list is
 * empty or still inside the batching window (fewer than 5 and younger than
 * `batchMinutes`).
 */
export function buildProposalBatch(
  cfg: FleetConfig,
  batchId: string,
  items: ProposedTask[],
  nowMs: number = Date.now(),
): ProposalBatch | null {
  if (!items.length) return null;
  const oldest = Math.min(...items.map((t) => Date.parse(t.created)));
  const batchWait = (cfg.autonomy?.batchMinutes ?? 15) * 60_000;
  if (nowMs - oldest < batchWait && items.length < 5) return null;

  const sliced = items.slice(0, 9);
  const lines = sliced.map((t, i) => `${i + 1}. ${t.title} (${t.agent})`);
  const options = ['all', 'none', ...lines.map((_, i) => String(i + 1))];
  return {
    id: batchId,
    itemIds: sliced.map((t) => t.id),
    question: 'Which of these should we do?',
    lines,
    options,
    notifyText: [
      `*${batchId}* wants to do these — please confirm:`,
      ...lines,
      `Reply \`${batchId} 1,3\`, \`${batchId} all\`, or \`${batchId} none\`.`,
    ].join('\n'),
  };
}

/**
 * Whether an existing unanswered proposals batch should be rebuilt: its listed
 * tasks left the proposed set, or new proposals arrived — but not more often
 * than `renotifyHours`.
 */
export function shouldRebuildBatch(
  cfg: FleetConfig,
  listedItemIds: string[],
  currentProposedIds: string[],
  notifiedOrCreatedIso: string,
  nowMs: number = Date.now(),
): 'keep' | 'rebuild' | 'close-empty' {
  const listed = listedItemIds.filter(Boolean);
  const current = new Set(currentProposedIds);
  const stale = listed.some((id) => !current.has(id));
  const fresh = currentProposedIds.some((id) => !listed.includes(id));
  if (!stale && !fresh) return 'keep';
  const alive = listed.some((id) => current.has(id));
  const age = nowMs - Date.parse(notifiedOrCreatedIso);
  const renotify = (cfg.autonomy?.renotifyHours ?? 3) * 3600_000;
  if (alive && age < renotify) return 'keep';
  if (!currentProposedIds.length) return 'close-empty';
  return 'rebuild';
}

export type ProposalResolution = {
  approved: string[];
  rejected: string[];
  note: string;
};

/** Parse the owner's answer to a proposals batch. */
export function resolveProposalAnswer(itemIds: string[], answer: string): ProposalResolution {
  const a = answer.trim().toLowerCase();
  const note = answer.replace(/^[\d,\s，]+|^(all|none)\s*/i, '').trim();
  if (a.startsWith('all')) {
    return { approved: [...itemIds], rejected: [], note };
  }
  if (a.startsWith('none')) {
    return { approved: [], rejected: [...itemIds], note };
  }
  const picked = new Set(
    (a.match(/^[\d,\s，]+/)?.[0] ?? '')
      .split(/[,，\s]+/)
      .filter(Boolean)
      .map(Number),
  );
  const approved: string[] = [];
  const rejected: string[] = [];
  itemIds.forEach((id, i) => {
    if (picked.has(i + 1)) approved.push(id);
    else rejected.push(id);
  });
  return { approved, rejected, note };
}

/** Shadow-judge accuracy against owner answers. */
export function judgeAccuracy(
  rows: Array<{
    shadowVerdict?: string;
    shadowAgree?: string;
    answeredBy?: string;
    agent?: string;
  }>,
  agent?: string,
): {
  samples: number;
  wouldDecide: number;
  scored: number;
  agreed: number;
  accuracy: number | null;
} {
  const filtered = rows.filter(
    (m) => m.shadowVerdict && (m.answeredBy ?? '').startsWith('owner') && (!agent || m.agent === agent),
  );
  const scored = filtered.filter((m) => m.shadowAgree === 'yes' || m.shadowAgree === 'no');
  const agree = scored.filter((m) => m.shadowAgree === 'yes');
  const decided = filtered.filter((m) => m.shadowVerdict === 'decided');
  return {
    samples: filtered.length,
    wouldDecide: decided.length,
    scored: scored.length,
    agreed: agree.length,
    accuracy: scored.length ? +(agree.length / scored.length).toFixed(2) : null,
  };
}
