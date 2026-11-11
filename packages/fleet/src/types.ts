/**
 * Shared shapes for the fleet layer. On-disk Markdown documents (tasks,
 * decisions, memory) carry these fields in their front matter; the wire
 * protocol gains matching frames in a later slice.
 */

/** How much the fleet may decide without the owner. Only the owner changes this. */
export type AutonomyLevel = 'onboarding' | 'assisted' | 'autonomous';

export type AutonomyConfig = {
  level?: AutonomyLevel;
  /** Per-agent override once that role has earned trust. */
  agents?: Partial<Record<string, AutonomyLevel>>;
  /** Onboarding: wait this long (minutes) before batching proposed tasks into one card. */
  batchMinutes?: number;
  /** Rebuild an unanswered proposals batch at most this often (hours). */
  renotifyHours?: number;
  /**
   * Assisted only: when true, follow-up tasks still need owner approval.
   * Default false — assisted trusts follow-ups once the parent was approved.
   */
  assistedApproveFollowups?: boolean;
  /**
   * Named read-only routines that may run without approval (same effect as
   * marking the routine `readonly` in config).
   */
  autoRoutines?: string[];
};

export type FleetConfig = {
  autonomy?: AutonomyConfig;
  gates?: {
    /**
     * Extra Claude Code tool patterns to hard-block (Bash(…:*) shapes).
     * Never unlocked by a decision card — same as noop `[gates].extra`.
     */
    extra?: string[];
    /** When false, skip the default GitHub REST-loop gates. */
    githubRest?: boolean;
  };
  judge?: {
    enabled?: boolean;
    /**
     * Optional local command that reads the judge prompt on stdin and prints
     * `VERDICT … ANSWER …` on stdout. When unset, the daemon uses the
     * lessons-aware heuristic (still no permissionMode / bypass).
     */
    command?: string;
    args?: string[];
    /** Soft timeout for the judge command (ms). Default 45s. */
    timeoutMs?: number;
  };
  /**
   * Which device harness routines may dispatch to (`claude`, `codex`, …).
   * Required for self-started work — same rule as the console: no silent default.
   */
  dispatch?: {
    harness?: string;
  };
};

/** A task the fleet proposed for itself; waiting for owner batch approval. */
export type ProposedTask = {
  id: string;
  title: string;
  agent: string;
  source: string;
  created: string;
};

/** Open decision card waiting for the owner (or the judge). */
export type OpenDecision = {
  id: string;
  task?: string;
  /** Supervisor cards may cover several tasks. */
  tasks?: string;
  agent?: string;
  host?: string;
  created: string;
  question: string;
  recommendation?: string;
  options: string[];
  kind?: 'menu' | 'proposals' | 'decision';
  /** Items in a proposals batch (task ids). */
  items?: string[];
  notified?: string;
  shadowVerdict?: string;
  shadowAnswer?: string;
};
