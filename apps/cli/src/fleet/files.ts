/**
 * Read/write Markdown (and JSON) under the fleet home for the console.
 * Paths are relative to FLEET_HOME and must stay inside allowed roots.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative, sep } from 'node:path';
import { FLEET_HOME } from './home.ts';

const ALLOWED_ROOTS = new Set([
  'memory',
  'channels',
  'policies',
  'tasks',
  'decisions',
  'journal',
  'agents',
  'routines.toml',
  'config.json',
  'config.toml',
]);

export type FleetListEntry = { path: string; bytes: number; updatedAt: number };

function assertSafe(rel: string): string {
  const cleaned = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('..') || cleaned.startsWith('/')) {
    throw new Error('invalid fleet path');
  }
  const top = cleaned.split('/')[0]!;
  if (!ALLOWED_ROOTS.has(top) && !ALLOWED_ROOTS.has(cleaned)) {
    throw new Error(`fleet path not allowed: ${top}`);
  }
  if (!/\.(md|toml|json|txt)$/i.test(cleaned) && !cleaned.endsWith('/')) {
    // list dirs ok; files need a text extension
    if (cleaned.includes('/')) throw new Error('fleet file must be .md/.toml/.json/.txt');
  }
  return cleaned;
}

function resolveUnderHome(rel: string, home: string): string {
  const safe = assertSafe(rel);
  const full = normalize(join(home, safe));
  const root = normalize(home) + sep;
  if (full !== normalize(home) && !full.startsWith(root)) {
    throw new Error('fleet path escapes home');
  }
  return full;
}

/** List files under a relative directory (non-recursive one level, or memory/*). */
export function fleetList(dir: string, home = FLEET_HOME): FleetListEntry[] {
  const safe = assertSafe(dir.endsWith('/') ? dir.slice(0, -1) : dir);
  const full = resolveUnderHome(safe, home);
  if (!existsSync(full)) return [];
  const st = statSync(full);
  if (!st.isDirectory()) {
    return [{ path: safe, bytes: st.size, updatedAt: st.mtimeMs }];
  }
  const out: FleetListEntry[] = [];
  for (const name of readdirSync(full).toSorted()) {
    if (name.startsWith('.')) continue;
    const child = join(full, name);
    const cst = statSync(child);
    if (cst.isDirectory()) continue;
    if (!/\.(md|toml|json|txt)$/i.test(name)) continue;
    out.push({
      path: relative(home, child).replace(/\\/g, '/'),
      bytes: cst.size,
      updatedAt: cst.mtimeMs,
    });
  }
  return out;
}

export function fleetRead(path: string, home = FLEET_HOME): { path: string; content: string } {
  const full = resolveUnderHome(path, home);
  if (!existsSync(full) || !statSync(full).isFile()) throw new Error('fleet file not found');
  return { path: assertSafe(path), content: readFileSync(full, 'utf8') };
}

export function fleetWrite(path: string, content: string, home = FLEET_HOME): { path: string; bytes: number } {
  if (content.length > 200_000) throw new Error('fleet file too large');
  const full = resolveUnderHome(path, home);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  return { path: assertSafe(path), bytes: Buffer.byteLength(content, 'utf8') };
}

/** Ensure channels/ exists with a README so the console has somewhere to write. */
export function ensureChannelsDir(home = FLEET_HOME): void {
  const dir = join(home, 'channels');
  mkdirSync(dir, { recursive: true });
  const readme = join(dir, 'README.md');
  if (!existsSync(readme)) {
    writeFileSync(
      readme,
      [
        '# Channels',
        '',
        'Work topics (noop-style). Each `.md` file is a channel: title in the heading, goal in the body.',
        'The console lists them; the dispatcher may tag tasks with channel names.',
        '',
      ].join('\n'),
    );
  }
}
