/**
 * Automated verification runner for isolated `pharos/*` Git worktrees.
 *
 * Detects the repository's native test/check command (or uses an explicit override),
 * runs it strictly inside a confined Pharos worktree with a bounded timeout and
 * tail-truncated output, and returns a structured verdict so the UI can either green-light
 * PR/Merge or feed failures back into the active agent session for self-healing.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertPharosWorktree, DEFAULT_WORKTREES_DIR } from './worktree.ts';

const MAX_OUTPUT_CHARS = 6_000;
const DEFAULT_TIMEOUT_MS = 120_000;

export interface WorktreeVerifyResult {
  ok: boolean;
  command: string;
  exitCode: number;
  output: string;
  durationMs: number;
}

function detectNodeRunner(cwd: string): 'pnpm' | 'yarn' | 'bun' | 'npm' {
  if (existsSync(join(cwd, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(cwd, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(cwd, 'bun.lock')) || existsSync(join(cwd, 'bun.lockb'))) return 'bun';
  return 'npm';
}

/** Auto-detect a standard verification command for the given project directory. */
export function detectVerifyCommand(cwd: string): string | null {
  const pkgPath = join(cwd, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      const scripts = pkg.scripts ?? {};
      const runner = detectNodeRunner(cwd);
      const runPrefix = runner === 'npm' ? 'npm run' : runner;
      if (scripts.check) return `${runPrefix} check`;
      if (scripts.test && !scripts.test.includes('no test specified')) {
        return runner === 'npm' ? 'npm test' : `${runner} test`;
      }
      if (scripts.typecheck) return `${runPrefix} typecheck`;
    } catch {
      // Fall through to other ecosystems.
    }
  }
  if (existsSync(join(cwd, 'Cargo.toml'))) return 'cargo test';
  if (existsSync(join(cwd, 'go.mod'))) return 'go test ./...';
  if (existsSync(join(cwd, 'pyproject.toml')) || existsSync(join(cwd, 'pytest.ini'))) return 'pytest';
  return null;
}

function tailOutput(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= MAX_OUTPUT_CHARS) return trimmed;
  return `…[truncated ${trimmed.length - MAX_OUTPUT_CHARS} chars]\n${trimmed.slice(-MAX_OUTPUT_CHARS)}`;
}

/** Execute verification strictly inside a Pharos-managed worktree. */
export function verifyWorktree(
  cwd: string,
  opts?: { command?: string; baseDir?: string; timeoutMs?: number },
): WorktreeVerifyResult {
  const info = assertPharosWorktree(cwd, opts?.baseDir ?? DEFAULT_WORKTREES_DIR);
  const command = opts?.command?.trim() || detectVerifyCommand(info.path);
  if (!command) {
    throw new Error('Could not auto-detect a verify/test command (pass an explicit command or add a test script)');
  }

  const started = Date.now();
  const proc = spawnSync(command, {
    cwd: info.path,
    shell: true,
    encoding: 'utf8',
    timeout: opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, CI: 'true' },
  });
  const durationMs = Math.max(1, Date.now() - started);
  const combined = `${proc.stdout ?? ''}${proc.stderr ? `\n${proc.stderr}` : ''}`;
  const timedOut = proc.error?.message?.includes('ETIMEDOUT') || proc.signal === 'SIGTERM';
  const exitCode = proc.status ?? (timedOut ? 124 : 1);
  const output = tailOutput(
    timedOut
      ? `${combined}\n[pharos] Verification timed out after ${opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS}ms`
      : combined,
  );

  return {
    ok: exitCode === 0 && !proc.error,
    command,
    exitCode,
    output: output || (exitCode === 0 ? 'All checks passed.' : `Command exited with code ${exitCode}.`),
    durationMs,
  };
}
