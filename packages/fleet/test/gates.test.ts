import { describe, expect, it } from 'vitest';
import { claudeDisallowed, isGatedBash } from '../src/gates.ts';

describe('claudeDisallowed', () => {
  it('includes merge and force-push by default', () => {
    const list = claudeDisallowed();
    expect(list).toContain('Bash(gh pr merge:*)');
    expect(list).toContain('Bash(git push --force:*)');
    expect(list).toContain('Bash(gh api repos/:*)');
  });

  it('returns nothing when overridden for one run', () => {
    expect(claudeDisallowed({}, true)).toEqual([]);
  });

  it('merges extras and can drop REST gates', () => {
    const list = claudeDisallowed({
      githubRest: false,
      extra: ['Bash(kubectl delete:*)'],
    });
    expect(list).not.toContain('Bash(gh api repos/:*)');
    expect(list).toContain('Bash(kubectl delete:*)');
  });
});

describe('isGatedBash', () => {
  it('matches gated prefixes', () => {
    expect(isGatedBash('gh pr merge 12 --squash')).toBe(true);
    expect(isGatedBash('git push --force origin agent/x')).toBe(true);
    expect(isGatedBash('pnpm publish')).toBe(true);
  });

  it('lets ordinary commands through', () => {
    expect(isGatedBash('gh pr view 12')).toBe(false);
    expect(isGatedBash('git push origin agent/x')).toBe(false);
    expect(isGatedBash('pnpm test')).toBe(false);
  });
});
