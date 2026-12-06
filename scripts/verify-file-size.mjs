/**
 * Gate: the "~500 lines per file" rule in AGENTS.md, actually enforced — as a ratchet.
 *
 * A rule nobody can check is a wish: this one was written down and then broken by two
 * files. But a hard ceiling plus a blanket exemption list is the other failure — an exempted
 * file is exempt at any size, forever, and the list only ever grows.
 *
 * So the ceiling ratchets instead. A file already over the limit is recorded in
 * scripts/file-size-baseline.json at the length it had when it was recorded, and from then
 * on it may shrink but never grow. Ordinary feature work owes no cleanup; it just may not
 * make things worse. A new file over the limit fails outright, because nothing forced it to
 * be born that way.
 *
 * Tests are exempt — a long test file is usually a well-covered unit.
 *
 *   node scripts/verify-file-size.mjs           check
 *   node scripts/verify-file-size.mjs --write   re-record the baseline after splitting or
 *                                               after a deliberate, reviewed exceedance
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BASELINE = join(ROOT, 'scripts/file-size-baseline.json');
const LIMIT = 500;
const SKIP = new Set(['node_modules', '.git', 'dist', 'public', 'target', '.wrangler', '.nsh', 'test']);
const write = process.argv.includes('--write');

const baseline = (() => {
  try {
    return JSON.parse(readFileSync(BASELINE, 'utf8'));
  } catch {
    return {};
  }
})();

/** path -> current line count, for every source file over the limit. */
const over = {};

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full);
      continue;
    }
    if (!/\.(ts|tsx|mjs|js)$/.test(entry) || entry.endsWith('.test.ts') || entry.endsWith('.test.tsx')) continue;
    const lines = readFileSync(full, 'utf8').split('\n').length;
    if (lines > LIMIT) over[relative(ROOT, full)] = lines;
  }
}

walk(ROOT);

if (write) {
  writeFileSync(BASELINE, `${JSON.stringify(over, null, 2)}\n`);
  const count = Object.keys(over).length;
  console.log(`verify-file-size: recorded ${count} file(s) over ${LIMIT} lines`);
  process.exit(0);
}

const errors = [];

for (const [path, lines] of Object.entries(over)) {
  const recorded = baseline[path];
  if (recorded === undefined) {
    errors.push(
      `${path}: ${lines} lines (limit ${LIMIT}) — split it by responsibility. Recording a new file ` +
        `in the baseline is for a deliberate, reviewed exceedance, not a default.`,
    );
  } else if (lines > recorded) {
    errors.push(
      `${path}: grew to ${lines} lines, over its recorded ${recorded}. This file is already past ` +
        `the limit; the change need not fix that, but it may not make it worse.`,
    );
  }
}

// A file that shrank below its record, or dropped under the limit entirely, is good news the
// baseline should absorb — otherwise the ratchet quietly stops holding at the old, looser mark.
const stale = Object.keys(baseline).filter((path) => (over[path] ?? 0) < baseline[path]);
if (stale.length > 0) {
  errors.push(
    `baseline is looser than reality for ${stale.join(', ')} — re-record it with ` +
      `"node scripts/verify-file-size.mjs --write" so the ratchet holds at the new mark.`,
  );
}

if (errors.length > 0) {
  console.error(`verify-file-size: ${errors.length} problem(s)\n`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}
console.log(`verify-file-size: ok (${Object.keys(baseline).length} file(s) held at their recorded length)`);
