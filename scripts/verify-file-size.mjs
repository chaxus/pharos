/**
 * Gate: the "~500 lines per file" rule in AGENTS.md, actually enforced.
 *
 * A rule nobody can check is a wish: this one was written down and then broken by
 * two files. Tests are exempt — a long test file is usually a well-covered unit.
 *
 * Raising a ceiling is a real option, but it is a diff someone has to justify:
 * add the file to EXCEPTIONS with a reason, do not raise LIMIT.
 *
 * Run: node scripts/verify-file-size.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LIMIT = 500;
const SKIP = new Set(['node_modules', '.git', 'dist', 'public', 'target', '.wrangler', 'test']);

/** path -> why this file is allowed to exceed LIMIT. */
const EXCEPTIONS = {};

const errors = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full);
      continue;
    }
    if (!/\.(ts|tsx|mjs|js)$/.test(entry) || entry.endsWith('.test.ts')) continue;

    const path = relative(ROOT, full);
    const lines = readFileSync(full, 'utf8').split('\n').length;
    if (lines <= LIMIT || path in EXCEPTIONS) continue;
    errors.push(`${path}: ${lines} lines (limit ${LIMIT}) — split by responsibility, or add it to EXCEPTIONS with a reason`);
  }
}

walk(ROOT);

if (errors.length > 0) {
  console.error(`verify-file-size: ${errors.length} file(s) over the limit\n`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}
console.log('verify-file-size: ok');
