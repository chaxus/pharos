/**
 * Isolated Git worktrees for parallel agent sessions (`herdr`-inspired).
 *
 * Worktrees live outside the user's repository under `~/.config/agents/worktrees/`
 * so parallel sessions never collide on files or leave untracked directories inside
 * the main working tree.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { WorktreeInfo } from '@alixex/agents-protocol';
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

function gitOut(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function resolveMainRepoRoot(worktreePath: string): string {
  const commonDir = gitOut(worktreePath, ['rev-parse', '--git-common-dir']);
  const absCommon = resolve(worktreePath, commonDir);
  return dirname(absCommon);
}

function resolveBaseBranch(repoRoot: string): string {
  try {
    const head = gitOut(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (head && head !== 'HEAD') return head;
  } catch {}
  return 'main';
}

export function assertPharosWorktree(cwd: string, baseDir: string = DEFAULT_WORKTREES_DIR): WorktreeInfo {
  const realCwd = realpathSync(cwd);
  let realBase: string;
  try {
    realBase = realpathSync(baseDir);
  } catch {
    realBase = resolve(baseDir);
  }
  const insideBase = realCwd === realBase || realCwd.startsWith(`${realBase}/`);
  const branch = gitOut(realCwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!insideBase || !branch.startsWith('pharos/')) {
    throw new Error('Not a Pharos isolated worktree (expected a pharos/* branch under worktrees/)');
  }
  const repoRoot = resolveMainRepoRoot(realCwd);
  const baseBranch = resolveBaseBranch(repoRoot);
  const aheadRaw = gitOut(realCwd, ['rev-list', '--count', `${baseBranch}..HEAD`]);
  const statusOut = gitOut(realCwd, ['status', '--porcelain']);
  const dirtyFiles = statusOut ? statusOut.split('\n').filter(Boolean).length : 0;
  return {
    isWorktree: true,
    path: realCwd,
    branch,
    baseBranch,
    repoRoot,
    ahead: Number.parseInt(aheadRaw, 10) || 0,
    dirtyFiles,
  };
}

export function inspectWorktree(cwd: string, baseDir: string = DEFAULT_WORKTREES_DIR): WorktreeInfo {
  try {
    return assertPharosWorktree(cwd, baseDir);
  } catch {
    return {
      isWorktree: false,
      path: cwd,
      branch: '',
      baseBranch: '',
      repoRoot: '',
      ahead: 0,
      dirtyFiles: 0,
    };
  }
}

export function openWorktreePr(
  cwd: string,
  opts?: { title?: string; body?: string; baseDir?: string },
): { url: string; branch: string } {
  const info = assertPharosWorktree(cwd, opts?.baseDir);
  if (info.dirtyFiles > 0) {
    throw new Error(`Worktree has ${info.dirtyFiles} uncommitted file(s); commit or clean first`);
  }
  gitOut(info.path, ['push', '-u', 'origin', info.branch]);
  const args = ['pr', 'create', '--base', info.baseBranch, '--head', info.branch];
  if (opts?.title?.trim()) {
    args.push('--title', opts.title.trim(), '--body', opts.body?.trim() || 'Created from Pharos worktree.');
  } else {
    args.push('--fill');
  }
  const url = execFileSync('gh', args, {
    cwd: info.path,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  return { url, branch: info.branch };
}

export function mergeWorktree(
  cwd: string,
  baseDir: string = DEFAULT_WORKTREES_DIR,
): { mergedInto: string; branch: string } {
  const info = assertPharosWorktree(cwd, baseDir);
  if (info.dirtyFiles > 0) {
    throw new Error(`Worktree has ${info.dirtyFiles} uncommitted file(s); commit changes before merging`);
  }
  gitOut(info.repoRoot, ['merge', '--no-edit', info.branch]);
  return { mergedInto: info.baseBranch, branch: info.branch };
}

export function cleanWorktree(
  cwd: string,
  baseDir: string = DEFAULT_WORKTREES_DIR,
): { removed: boolean; branch: string } {
  const info = assertPharosWorktree(cwd, baseDir);
  const removed = removeSessionWorktree(info.repoRoot, info.path);
  try {
    gitOut(info.repoRoot, ['branch', '-D', info.branch]);
  } catch {
    // Best-effort branch cleanup if already deleted.
  }
  return { removed, branch: info.branch };
}
