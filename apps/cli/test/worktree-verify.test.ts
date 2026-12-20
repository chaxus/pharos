import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionWorktree } from '../src/worktree.ts';
import { detectVerifyCommand, verifyWorktree } from '../src/worktree-verify.ts';

function git(cwd: string, args: string[]) {
  execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
}

describe('worktree verification', () => {
  let root: string;
  let repo: string;
  let worktreesDir: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'pharos-wt-verify-'));
    repo = join(root, 'repo');
    worktreesDir = join(root, 'worktrees');
    execFileSync('mkdir', ['-p', repo]);
    git(repo, ['init', '-b', 'main']);
    git(repo, ['config', 'user.email', 'test@example.com']);
    git(repo, ['config', 'user.name', 'Test']);
    writeFileSync(join(repo, 'README.md'), 'hello\n');
    git(repo, ['add', '.']);
    git(repo, ['commit', '-m', 'init']);
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('auto-detects pnpm check, npm test, cargo test, go test, and pytest', () => {
    writeFileSync(join(repo, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { check: 'echo ok', test: 'echo t' } }));
    expect(detectVerifyCommand(repo)).toBe('pnpm check');

    rmSync(join(repo, 'pnpm-lock.yaml'));
    writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'node -e "0"' } }));
    expect(detectVerifyCommand(repo)).toBe('npm test');

    rmSync(join(repo, 'package.json'));
    writeFileSync(join(repo, 'Cargo.toml'), '[package]\nname = "demo"\n');
    expect(detectVerifyCommand(repo)).toBe('cargo test');

    rmSync(join(repo, 'Cargo.toml'));
    writeFileSync(join(repo, 'go.mod'), 'module demo\n');
    expect(detectVerifyCommand(repo)).toBe('go test ./...');

    rmSync(join(repo, 'go.mod'));
    writeFileSync(join(repo, 'pyproject.toml'), '[project]\nname = "demo"\n');
    expect(detectVerifyCommand(repo)).toBe('pytest');
  });

  it('refuses to run outside a confined pharos/* worktree', () => {
    expect(() => verifyWorktree(repo, { command: 'echo hi', baseDir: worktreesDir })).toThrow(/Not a Pharos/);
  });

  it('runs verification inside a pharos/* worktree and captures pass and fail verdicts', () => {
    const wt = createSessionWorktree(repo, 'sess-verify1', worktreesDir);
    expect(wt.ok).toBe(true);
    if (!wt.ok) return;

    const pass = verifyWorktree(wt.path, { command: 'node -e "console.log(\'GREEN\')"', baseDir: worktreesDir });
    expect(pass.ok).toBe(true);
    expect(pass.exitCode).toBe(0);
    expect(pass.output).toContain('GREEN');

    const fail = verifyWorktree(wt.path, {
      command: 'node -e "console.error(\'BROKEN_ASSERT\'); process.exit(2)"',
      baseDir: worktreesDir,
    });
    expect(fail.ok).toBe(false);
    expect(fail.exitCode).toBe(2);
    expect(fail.output).toContain('BROKEN_ASSERT');
  });
});
