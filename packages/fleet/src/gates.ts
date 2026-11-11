/**
 * Dumb, hard-coded gates for irreversible / outward-facing actions.
 * Enforced mechanically — never left to model judgment.
 *
 * Semantics match huacnlee/noop (MIT) `src/gates.ts`:
 * - Approving a decision unlocks **APPROVABLE_GATES** (and REST etiquette)
 *   for that run only via `override: true`.
 * - **ALWAYS_GATES** and `[gates].extra` stay denied even under override —
 *   a card does not record which action it approved, so those cannot unlock.
 *
 * In agents this list is checked inside `canUseTool` (additive). It must never
 * be wired through `allowedTools` / `permissionMode`, which would bypass the
 * machine's own deny rules (see the first-day postmortem). Noop's runner passes
 * the same patterns as Claude Code `--disallowedTools` under
 * `bypassPermissions`; we deliberately keep the local permission system and
 * only reuse the gate list + override split.
 */

/** "Must ask" actions (policies/autonomy.md): an owner decision may approve these for one run. */
export const APPROVABLE_GATES = [
  'Bash(gh pr merge:*)',
  'Bash(gh pr review --approve:*)',
  'Bash(gh release create:*)',
  'Bash(gh repo edit:*)',
  'Bash(git push --force:*)',
  'Bash(git push -f:*)',
  'Bash(git push origin main:*)',
  'Bash(git push origin master:*)',
  'Bash(cargo publish:*)',
  'Bash(npm publish:*)',
  'Bash(bun publish:*)',
  'Bash(pnpm publish:*)',
] as const;

/** Never a legitimate outcome of a decision card: denied even under gate override. */
export const ALWAYS_GATES = [
  'Bash(gh repo delete:*)',
  'Bash(gh secret:*)',
  'Bash(rm -rf /:*)',
  'Bash(rm -rf ~:*)',
] as const;

export const DEFAULT_GATES = [...APPROVABLE_GATES, ...ALWAYS_GATES] as const;

/**
 * GitHub REST loops burn the owner's shared quota. Blocked by default; the
 * runner still allows normal `gh pr` / `gh issue` / GraphQL one-shots.
 * Relaxed under override (same as noop — an approved settings change may need one).
 */
export const GH_REST_GATES = ['Bash(gh api repos/:*)', 'Bash(gh api --method:*)'] as const;

export type GatesConfig = {
  /**
   * Owner hard-block list. A decision card cannot name which entry it approved,
   * so extras stay denied even under override (noop).
   */
  extra?: string[];
  /** When false, omit GH_REST_GATES. Default true. */
  githubRest?: boolean;
};

/**
 * Patterns still blocked for this run.
 * `override: true` keeps ALWAYS_GATES + extra; drops APPROVABLE and REST.
 */
export function claudeDisallowed(cfg: GatesConfig = {}, override = false): string[] {
  if (override) return [...ALWAYS_GATES, ...(cfg.extra ?? [])];
  const rest = cfg.githubRest === false ? [] : [...GH_REST_GATES];
  return [...DEFAULT_GATES, ...rest, ...(cfg.extra ?? [])];
}

/**
 * Rough ACP / canUseTool check: does this bash command match a gated pattern
 * still active under the current override state?
 * Patterns use Claude's `Bash(prefix:*)` shape; we compare the prefix only.
 */
export function isGatedBash(command: string, cfg: GatesConfig = {}, override = false): boolean {
  const list = claudeDisallowed(cfg, override);
  const normalized = command.trim().replace(/\s+/g, ' ');
  for (const pattern of list) {
    const m = /^Bash\((.+):\*\)$/.exec(pattern);
    if (!m) continue;
    const prefix = m[1]!;
    if (normalized === prefix || normalized.startsWith(prefix + ' ')) return true;
  }
  return false;
}
