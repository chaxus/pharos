/**
 * Build `@alixex/agents-cli` as a single self-contained npm package.
 *
 * Compiles `packages/protocol`, `packages/fleet`, and `apps/cli` with `tsc`, copies
 * the compiled internal packages into `apps/cli/dist/_vendor/`, and rewrites bare
 * `@alixex/agents-protocol` / `@alixex/agents-fleet` specifiers in `dist/**\/*.js`
 * to relative paths. Keeps `packages/*` private in the workspace with zero bundler deps.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cliDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = resolve(cliDir, '../..');
const distDir = join(cliDir, 'dist');
const vendorDir = join(distDir, '_vendor');

const INTERNAL = [
  { name: '@alixex/agents-protocol', srcDir: join(rootDir, 'packages/protocol'), vendorName: 'protocol' },
  { name: '@alixex/agents-fleet', srcDir: join(rootDir, 'packages/fleet'), vendorName: 'fleet' },
];

const tscBin = join(cliDir, 'node_modules/.bin/tsc');

rmSync(distDir, { recursive: true, force: true });

for (const pkg of INTERNAL) {
  execFileSync(tscBin, ['-p', 'tsconfig.build.json'], { cwd: pkg.srcDir, stdio: 'inherit' });
}
execFileSync(tscBin, ['-p', 'tsconfig.build.json'], { cwd: cliDir, stdio: 'inherit' });

for (const pkg of INTERNAL) {
  cpSync(join(pkg.srcDir, 'dist'), join(vendorDir, pkg.vendorName), { recursive: true });
}

function rewriteDir(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (full === vendorDir) continue;
    const st = statSync(full);
    if (st.isDirectory()) {
      rewriteDir(full);
      continue;
    }
    if (!entry.endsWith('.js')) continue;

    let code = readFileSync(full, 'utf8');
    let changed = false;
    for (const pkg of INTERNAL) {
      if (!code.includes(pkg.name)) continue;
      const target = join(vendorDir, pkg.vendorName, 'index.js');
      let rel = relative(dirname(full), target).replace(/\\/g, '/');
      if (!rel.startsWith('.')) rel = `./${rel}`;
      const re = new RegExp(`(['"])${pkg.name.replace('/', '\\/')}\\1`, 'g');
      const next = code.replace(re, `$1${rel}$1`);
      if (next !== code) {
        code = next;
        changed = true;
      }
    }
    if (changed) writeFileSync(full, code, 'utf8');
  }
}

rewriteDir(distDir);
