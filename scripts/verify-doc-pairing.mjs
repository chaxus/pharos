/**
 * Gate: bilingual README pairs stay in sync.
 *
 * A pair is `X.md` plus its sibling `X.zh-CN.md`. The record in
 * scripts/doc-pairing.json holds the git blob hash of each side as of the last time
 * the two were confirmed to say the same thing — blob hashes, not commit hashes, so
 * a pair edited inside one commit is still checkable. Editing one side without
 * bringing the other along goes red.
 *
 * Structure is checked too (heading depth sequence, fenced-block count): the common
 * drift is a section added to one language and forgotten in the other.
 *
 * What this cannot check: whether the two sides actually say the same thing. A green
 * run means the pair was confirmed at these exact contents, not that the confirmation
 * was sound. That half is review's.
 *
 *   node scripts/verify-doc-pairing.mjs           check every pair
 *   node scripts/verify-doc-pairing.mjs --write   re-record after updating both sides
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const RECORD = join(ROOT, 'scripts/doc-pairing.json');
const SKIP = new Set(['node_modules', '.git', 'dist', 'public', 'target', '.wrangler']);
const write = process.argv.includes('--write');

const blobHash = (file) => execFileSync('git', ['hash-object', file], { cwd: ROOT }).toString().trim();

/** Heading depths in order, plus the fenced-block count: the cheap structural signature. */
function signature(text) {
  const lines = text.split('\n');
  const headings = [];
  let fences = 0;
  let inFence = false;
  for (const line of lines) {
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence;
      if (inFence) fences++;
      continue;
    }
    if (inFence) continue;
    const heading = /^(#{1,6})\s/.exec(line);
    if (heading) headings.push(heading[1].length);
  }
  return { headings: headings.join(','), fences };
}

function pairs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      pairs(full, out);
    } else if (entry.endsWith('.zh-CN.md')) {
      const en = full.replace(/\.zh-CN\.md$/, '.md');
      out.push([relative(ROOT, en), relative(ROOT, full)]);
    }
  }
  return out;
}

const record = (() => {
  try {
    return JSON.parse(readFileSync(RECORD, 'utf8'));
  } catch {
    return {};
  }
})();

const errors = [];
const found = pairs(ROOT);

for (const [en, zh] of found) {
  const enHash = blobHash(join(ROOT, en));
  const zhHash = blobHash(join(ROOT, zh));

  const enSig = signature(readFileSync(join(ROOT, en), 'utf8'));
  const zhSig = signature(readFileSync(join(ROOT, zh), 'utf8'));
  if (enSig.headings !== zhSig.headings) {
    errors.push(`${en} / ${zh}: heading structure differs — one side gained or lost a section`);
    continue;
  }
  if (enSig.fences !== zhSig.fences) {
    errors.push(`${en} / ${zh}: ${enSig.fences} code block(s) vs ${zhSig.fences}`);
    continue;
  }

  if (write) {
    record[en] = { [en]: enHash, [zh]: zhHash };
    continue;
  }

  const confirmed = record[en];
  if (!confirmed) {
    errors.push(`${en} / ${zh}: never confirmed — run "node scripts/verify-doc-pairing.mjs --write"`);
  } else if (confirmed[en] !== enHash || confirmed[zh] !== zhHash) {
    const side = confirmed[en] !== enHash ? en : zh;
    errors.push(
      `${side} changed since the pair was last confirmed — update the counterpart, then re-record with --write`,
    );
  }
}

if (write) {
  writeFileSync(RECORD, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`verify-doc-pairing: recorded ${found.length} pair(s)`);
}

if (errors.length > 0) {
  console.error(`verify-doc-pairing: ${errors.length} problem(s)\n`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}
if (!write) console.log(`verify-doc-pairing: ok (${found.length} pair(s))`);
