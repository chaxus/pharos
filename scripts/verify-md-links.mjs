/**
 * Gate: every relative markdown link resolves to a file that exists.
 *
 * Cross-references between notes are the only thing holding the decision history
 * together; a link that rots on a `git mv` is worse than no link, because it reads
 * as authority until someone clicks it. External URLs, anchors and mailto: are the
 * caller's problem — this only checks what the repository owns.
 *
 * Run: node scripts/verify-md-links.mjs
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKIP = new Set(['node_modules', '.git', 'dist', 'public', 'target', '.wrangler']);

const LINK = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

function markdownFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) markdownFiles(full, out);
    else if (entry.endsWith('.md')) out.push(full);
  }
  return out;
}

const errors = [];

for (const file of markdownFiles(ROOT)) {
  const text = readFileSync(file, 'utf8');
  const lines = text.split('\n');
  let inFence = false;

  lines.forEach((line, index) => {
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;

    // A link shown as an example inside `inline code` documents the form, not a target.
    for (const match of line.replaceAll(/`[^`]*`/g, '').matchAll(LINK)) {
      const href = match[1];
      if (/^(https?:|mailto:|#|\/\/)/.test(href)) continue;

      const [path] = href.split('#');
      if (path === '') continue; // pure anchor

      const target = resolve(dirname(file), path);
      if (!existsSync(target)) {
        errors.push(`${relative(ROOT, file)}:${index + 1}: broken link -> ${href}`);
      }
    }
  });
}

if (errors.length > 0) {
  console.error(`verify-md-links: ${errors.length} broken link(s)\n`);
  for (const error of errors) console.error(`  ${error}`);
  process.exit(1);
}
console.log('verify-md-links: ok');
