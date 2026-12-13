/**
 * Isolated Git worktrees for parallel agent sessions (`herdr`-inspired).
 *
 * Worktrees live outside the user's repository under `~/.config/agents/worktrees/`
 * so parallel sessions never collide on files or leave untracked directories inside
 * the main working tree.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { CONFIG_DIR } from './cli.ts';

export const DEFAULT_WORKTREES_DIR = join(CONFIG_DIR, 'worktrees');

export type WorktreeResult =
  { ok: true; path: string; branch: string; repoRoot: string } | { ok: false; reason: string };

function shortTag(sessionId: string): string {
  const clean = sessionId.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  return (clean.slice(-8) || Date.now().toString(36)).slice(0, 8);
}

function safeSlug(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 40) || 'repo';
}

export function createSessionWorktree(
  cwd: string,
  sessionId: string,
  baseDir: string = DEFAULT_WORKTREES_DIR,
): WorktreeResult {
  let repoRoot: string;
  try {
    repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return { ok: false, reason: 'not a git repository' };
  }
  if (!repoRoot) return { ok: false, reason: 'not a git repository' };

  const tag = shortTag(sessionId);
  const branch = `pharos/${tag}`;
  const dirName = `${safeSlug(basename(repoRoot))}-${tag}`;
  const worktreePath = join(baseDir, dirName);

  try {
    mkdirSync(baseDir, { recursive: true });
    execFileSync('git', ['worktree', 'add', '-b', branch, worktreePath, 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, path: worktreePath, branch, repoRoot };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, reason: msg.split('\n')[0] || 'git worktree add failed' };
  }
}

export function removeSessionWorktree(repoRoot: string, worktreePath: string): boolean {
  try {
    execFileSync('git', ['worktree', 'remove', '--force', worktreePath], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return true;
  } catch {
    return false;
  }
}
