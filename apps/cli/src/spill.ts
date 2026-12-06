/**
 * Large tool output spill protection + safe read-only workspace file browser.
 *
 * Inspired by deepseek-harness's `spill` and `ui-sidebar-files`:
 * - Outputs larger than SPILL_THRESHOLD are saved under `~/.config/agents/spill/` and
 *   replaced on the wire with a head+tail summary so Durable Object frames stay tiny.
 * - Workspace file listing and reading are strictly confined to allowed project roots
 *   or the spill directory via realpath checks (no path traversal).
 */
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import type { FsEntry } from '@alixex/agents-protocol';

export const SPILL_THRESHOLD = 4_000;
const HEAD_CHARS = 1_400;
const TAIL_CHARS = 800;
const MAX_SPILL_FILES = 60;
const DEFAULT_READ_CAP = 32_768;
const IGNORE_DIRS = new Set(['node_modules', '.git', '.nsh', 'dist', 'target', '.wrangler', '.next']);

export function defaultSpillDir(home = homedir()): string {
  return join(home, '.config', 'agents', 'spill');
}

/**
 * If `text` exceeds {@link SPILL_THRESHOLD}, write the full text to a bounded spill
 * directory and return a compact head + tail summary pointing at the file.
 */
export function spillLargeOutput(text: string, label: string, spillDir = defaultSpillDir()): string {
  if (text.length <= SPILL_THRESHOLD) return text;
  try {
    mkdirSync(spillDir, { recursive: true });
    const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32) || 'out';
    const file = join(spillDir, `${Date.now().toString(36)}-${safeLabel}.log`);
    writeFileSync(file, text, 'utf8');
    pruneSpillDir(spillDir);
    const bytes = Buffer.byteLength(text, 'utf8');
    const head = text.slice(0, HEAD_CHARS).trimEnd();
    const tail = text.slice(-TAIL_CHARS).trimStart();
    return `${head}\n\n… [${bytes} bytes spilled → ${file}] …\n\n${tail}`;
  } catch {
    return `${text.slice(0, HEAD_CHARS)}\n… [truncated ${text.length} chars]`;
  }
}

function pruneSpillDir(spillDir: string): void {
  const names = readdirSync(spillDir)
    .filter((n) => n.endsWith('.log'))
    .toSorted();
  if (names.length <= MAX_SPILL_FILES) return;
  for (const old of names.slice(0, names.length - MAX_SPILL_FILES)) {
    try {
      unlinkSync(join(spillDir, old));
    } catch {
      /* ignore concurrent removal */
    }
  }
}

function insideRoot(targetReal: string, rootReal: string): boolean {
  return targetReal === rootReal || targetReal.startsWith(rootReal + sep);
}

function assertAllowedPath(target: string, allowedRoots: readonly string[]): string {
  const targetReal = realpathSync(resolve(target));
  for (const root of allowedRoots) {
    try {
      const rootReal = realpathSync(resolve(root));
      if (insideRoot(targetReal, rootReal)) return targetReal;
    } catch {
      /* skip non-existent roots */
    }
  }
  throw new Error('Path is outside allowed workspace directories');
}

/** List entries inside `root`/`rel`, strictly confined to `allowedRoots`. */
export function workspaceList(
  root: string,
  rel = '',
  allowedRoots: readonly string[] = [],
  limit = 120,
): { root: string; rel: string; entries: FsEntry[] } {
  const rootReal = assertAllowedPath(root, allowedRoots);
  const dirReal = assertAllowedPath(resolve(rootReal, rel || '.'), [rootReal]);
  const raw = readdirSync(dirReal, { withFileTypes: true });
  const entries: FsEntry[] = [];
  for (const d of raw) {
    if (d.isDirectory() && IGNORE_DIRS.has(d.name)) continue;
    const full = join(dirReal, d.name);
    let bytes = 0;
    try {
      if (!d.isDirectory()) bytes = statSync(full).size;
    } catch {
      continue;
    }
    entries.push({
      name: d.name,
      path: full,
      isDir: d.isDirectory(),
      bytes,
    });
  }
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  return {
    root: rootReal,
    rel: relative(rootReal, dirReal),
    entries: entries.slice(0, limit),
  };
}

/** Read a text file strictly confined to `allowedRoots` (including the spill directory). */
export function workspaceRead(
  filePath: string,
  allowedRoots: readonly string[],
  maxBytes = DEFAULT_READ_CAP,
): { path: string; content: string; truncated: boolean; bytes: number } {
  const real = assertAllowedPath(filePath, allowedRoots);
  const st = statSync(real);
  if (!st.isFile()) throw new Error('Target is not a file');
  const cap = Math.max(1024, Math.min(maxBytes, 131_072));
  const buf = readFileSync(real);
  const truncated = buf.length > cap;
  const content = buf.subarray(0, cap).toString('utf8');
  return { path: real, content, truncated, bytes: buf.length };
}
