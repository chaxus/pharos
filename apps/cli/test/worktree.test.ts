import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionWorktree, removeSessionWorktree } from '../src/worktree.ts';

const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('git worktree isolation', () => {
  it('creates an isolated branch + worktree outside the repo and removes it cleanly', () => {
    const root = mkdtempSync(join(tmpdir(), 'pharos-wt-'));
    const repo = join(root, 'demo-repo');
    const wtBase = join(root, 'worktrees');
    dirs.push(root);

    execFileSync('git', ['init', repo], { stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo });
    writeFileSync(join(repo, 'README.md'), 'hello\n');
    execFileSync('git', ['add', '.'], { cwd: repo });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

    const created = createSessionWorktree(repo, 'sess-abc12345', wtBase);
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.branch).toBe('pharos/abc12345');
    expect(created.path.startsWith(wtBase)).toBe(true);
    expect(existsSync(join(created.path, 'README.md'))).toBe(true);

    expect(removeSessionWorktree(created.repoRoot, created.path)).toBe(true);
    expect(existsSync(created.path)).toBe(false);
  });

  it('returns ok:false gracefully for a non-git directory', () => {
    const plain = mkdtempSync(join(tmpdir(), 'pharos-nogit-'));
    dirs.push(plain);
    const res = createSessionWorktree(plain, 'sess-1', join(plain, 'wt'));
    expect(res.ok).toBe(false);
  });
});
