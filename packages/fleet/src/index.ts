/**
 * `@alixex/agents-fleet` — autonomous AI team primitives shared by the device CLI
 * and (later) the relay / console.
 *
 * This is the noop-inspired *product brain* only. Realtime sessions, ACP and
 * canUseTool stay in apps/cli + packages/protocol; do not drive permissions
 * through permissionMode / allowedTools from here.
 *
 * Concepts and several pure helpers are adapted from huacnlee/noop (MIT).
 * See notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md.
 */

export type { AutonomyConfig, AutonomyLevel, FleetConfig, OpenDecision, ProposedTask } from './types.ts';

export {
  buildProposalBatch,
  judgeAccuracy,
  judgeMayDecide,
  level,
  needsApproval,
  resolveProposalAnswer,
  shouldRebuildBatch,
  type ProposalBatch,
  type ProposalResolution,
} from './autonomy.ts';

export {
  choice,
  IGNORE,
  learnFromOwnerAnswer,
  linkRefs,
  parseReply,
  type JudgeVerdict,
  type ParsedReply,
  type ShadowScore,
} from './decisions.ts';

export {
  buildJudgePrompt,
  heuristicJudge,
  parseJudgeOutput,
  type JudgeCardInput,
  type JudgeOutput,
} from './judge-prompt.ts';

export {
  graduationAccepted,
  nextLevel,
  shouldProposeGraduation,
  type GraduationInput,
  type GraduationProposal,
} from './graduation.ts';

export { guestMayClaim, hostRole, isGuest, type HostRole } from './host-role.ts';

export {
  APPROVABLE_GATES,
  ALWAYS_GATES,
  claudeDisallowed,
  DEFAULT_GATES,
  GH_REST_GATES,
  isGatedBash,
  type GatesConfig,
} from './gates.ts';

export { classifyChoice, maybeAutoAnswer, type AutoChoiceRequest, type ChoiceKind } from './auto-choice.ts';
