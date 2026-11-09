/**
 * Dumb, hard-coded gates for irreversible / outward-facing actions.
 * Enforced mechanically (Claude Code `--disallowedTools`, or an ACP deny list),
 * never left to model judgment. After the owner approves a decision that names
 * a gate, the runner may pass `override: true` for that run only.
 *
 * Ported from huacnlee/noop (MIT) `src/gates.ts`. This list is additive: it must
 * never be wired through `allowedTools` / `permissionMode`, which would bypass
 * the machine's own deny rules (see the first-day postmortem).
 */

/** Default patterns blocked until the owner unlocks them for one run. */
export const DEFAULT_GATES = [
  'Bash(gh pr merge:*)',
  'Bash(gh pr review --approve:*)',
  'Bash(gh release create:*)',
  'Bash(gh repo delete:*)',
  'Bash(gh repo edit:*)',
  'Bash(gh secret:*)',
  'Bash(git push --force:*)',
  'Bash(git push -f:*)',
  'Bash(git push origin main:*)',
  'Bash(git push origin master:*)',
  'Bash(cargo publish:*)',
  'Bash(npm publish:*)',
  'Bash(bun publish:*)',
  'Bash(pnpm publish:*)',
  'Bash(rm -rf /:*)',
  'Bash(rm -rf ~:*)',
] as const;

/**
 * GitHub REST loops burn the owner's shared quota. Blocked by default; the
 * runner still allows normal `gh pr` / `gh issue` / GraphQL one-shots.
 */
export const GH_REST_GATES = ['Bash(gh api repos/:*)', 'Bash(gh api --method:*)'] as const;

export type GatesConfig = {
  extra?: string[];
  /** When false, omit GH_REST_GATES. Default true. */
  githubRest?: boolean;
};

/** Claude Code `--disallowedTools` list for one run. */
export function claudeDisallowed(cfg: GatesConfig = {}, override = false): string[] {
  if (override) return [];
  const rest = cfg.githubRest === false ? [] : [...GH_REST_GATES];
  return [...DEFAULT_GATES, ...rest, ...(cfg.extra ?? [])];
}

/**
 * Rough ACP / canUseTool check: does this bash command match a gated pattern?
 * Patterns use Claude's `Bash(prefix:*)` shape; we compare the prefix only.
 */
export function isGatedBash(command: string, cfg: GatesConfig = {}): boolean {
  const list = claudeDisallowed(cfg, false);
  const normalized = command.trim().replace(/\s+/g, ' ');
  for (const pattern of list) {
    const m = /^Bash\((.+):\*\)$/.exec(pattern);
    if (!m) continue;
    const prefix = m[1]!;
    if (normalized === prefix || normalized.startsWith(prefix + ' ')) return true;
  }
  return false;
}
