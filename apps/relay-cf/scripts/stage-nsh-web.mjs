/**
 * Stage the packaged `apps/client-nsh` Web bundle into `apps/relay-cf/public/app/`.
 *
 * - Copies all runtime assets (skipping redundant `.br` / `.gz` precompressed files
 *   since Cloudflare Assets compresses on the fly).
 * - Removes `public/app.html` so `/app` and `/app/` serve `public/app/index.html`.
 * - Injects `<base href="/app/">` and `<meta name="robots" content="noindex, nofollow">`
 *   so both `/app` and `/app/` resolve relative WASM/JS assets cleanly and stay noindex.
 * - Writes `public/_headers` with long-lived immutable caching for hashed `/app/` assets.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const srcDir = join(root, 'apps/client-nsh/.nsh/out/web/Pharos');
const publicDir = join(root, 'apps/relay-cf/public');
const targetDir = join(publicDir, 'app');

if (!existsSync(join(srcDir, 'index.html'))) {
  console.error(`stage-nsh-web: missing packaged web bundle at ${srcDir}`);
  process.exit(1);
}

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });
cpSync(srcDir, targetDir, {
  recursive: true,
  filter: (src) => !src.endsWith('.br') && !src.endsWith('.gz'),
});

// Remove legacy app.html so ASSETS serves public/app/index.html at /app and /app/.
rmSync(join(publicDir, 'app.html'), { force: true });

const indexPath = join(targetDir, 'index.html');
let html = readFileSync(indexPath, 'utf8');
if (!html.includes('<base ')) {
  html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<base href="/app/">');
}
if (!html.includes('noindex')) {
  html = html.replace(
    '<meta charset="utf-8">',
    '<meta charset="utf-8">\n<meta name="robots" content="noindex, nofollow">',
  );
}
writeFileSync(indexPath, html, 'utf8');

const headers = `# Immutable cache for content-hashed assets under /app/ and /assets/
/assets/*
  Cache-Control: public, max-age=31536000, immutable

/app/*.js
  Cache-Control: public, max-age=31536000, immutable

/app/*.wasm
  Cache-Control: public, max-age=31536000, immutable

/app/*.css
  Cache-Control: public, max-age=31536000, immutable

/app/*.bin
  Cache-Control: public, max-age=31536000, immutable

/app/icons/*
  Cache-Control: public, max-age=31536000, immutable
`;
writeFileSync(join(publicDir, '_headers'), headers, 'utf8');
console.log(`stage-nsh-web: staged ${srcDir} -> ${targetDir}`);
