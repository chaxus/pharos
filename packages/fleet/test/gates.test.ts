import { describe, expect, it } from 'vitest';
import { ALWAYS_GATES, APPROVABLE_GATES, claudeDisallowed, isGatedBash } from '../src/gates.ts';

describe('claudeDisallowed', () => {
  it('includes approvable and always gates by default', () => {
    const list = claudeDisallowed();
    expect(list).toContain('Bash(gh pr merge:*)');
    expect(list).toContain('Bash(git push --force:*)');
    expect(list).toContain('Bash(gh repo delete:*)');
    expect(list).toContain('Bash(gh api repos/:*)');
  });

  it('under override keeps ALWAYS + extra and drops approvable + REST (noop)', () => {
    const list = claudeDisallowed({ extra: ['Bash(kubectl delete:*)'] }, true);
    for (const g of ALWAYS_GATES) expect(list).toContain(g);
    expect(list).toContain('Bash(kubectl delete:*)');
    for (const g of APPROVABLE_GATES) expect(list).not.toContain(g);
    expect(list).not.toContain('Bash(gh api repos/:*)');
  });

  it('merges extras and can drop REST gates when not overridden', () => {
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
    expect(isGatedBash('gh secret set FOO')).toBe(true);
  });

  it('lets ordinary commands through', () => {
    expect(isGatedBash('gh pr view 12')).toBe(false);
    expect(isGatedBash('git push origin agent/x')).toBe(false);
    expect(isGatedBash('pnpm test')).toBe(false);
  });

  it('with override only matches always / extra', () => {
    expect(isGatedBash('gh pr merge 12 --squash', {}, true)).toBe(false);
    expect(isGatedBash('gh secret set FOO', {}, true)).toBe(true);
    expect(isGatedBash('rm -rf /', {}, true)).toBe(true);
    expect(isGatedBash('kubectl delete ns x', { extra: ['Bash(kubectl delete:*)'] }, true)).toBe(true);
  });
});
