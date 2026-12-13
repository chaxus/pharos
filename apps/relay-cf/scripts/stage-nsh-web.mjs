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

// Standalone same-origin WebAuthn Passkey helper page (runs native navigator.credentials
// outside the QuickJS WASM sandbox, sets HttpOnly cookie, and redirects back to `/`).
const passkeyHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Pharos Passkey</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#fafafa;color:#111}
  .card{max-width:360px;width:90%;padding:24px;border:1px solid #e5e5e5;border-radius:12px;background:#fff;text-align:center}
  .msg{font-size:13px;color:#555;margin:12px 0 18px}
  a,button{display:inline-block;padding:9px 16px;border-radius:8px;border:1px solid #111;background:#111;color:#fff;font-size:13px;text-decoration:none;cursor:pointer}
</style>
</head>
<body>
<div class="card">
  <h2 style="margin:0;font-size:18px">Pharos Passkey</h2>
  <p id="msg" class="msg">Waiting for Face ID / Touch ID…</p>
  <a href="/">Back to Pharos</a>
</div>
<script>
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
const msg = (t) => { document.getElementById('msg').textContent = t; };
(async () => {
  if (!window.PublicKeyCredential) { msg('WebAuthn Passkeys are not supported in this browser.'); return; }
  const mode = new URLSearchParams(location.search).get('mode') || 'login';
  try {
    if (mode === 'register') {
      const r1 = await fetch('/api/passkey/register/options', { method: 'POST', credentials: 'include' });
      if (!r1.ok) throw new Error('Sign in first before registering a passkey (' + r1.status + ')');
      const opt = await r1.json();
      const cred = await navigator.credentials.create({
        publicKey: {
          ...opt,
          challenge: fromB64u(opt.challenge),
          user: { ...opt.user, id: fromB64u(opt.user.id) },
          excludeCredentials: (opt.excludeCredentials || []).map(c => ({ ...c, id: fromB64u(c.id) })),
        }
      });
      if (!cred) throw new Error('Passkey creation cancelled');
      const spki = cred.response.getPublicKey && cred.response.getPublicKey();
      if (!spki) throw new Error('Browser did not expose SPKI public key');
      const label = (navigator.userAgentData?.platform || navigator.platform || 'Browser') + ' Passkey';
      const r2 = await fetch('/api/passkey/register/verify', {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ credentialId: b64u(cred.rawId), publicKeySpki: b64u(spki), clientDataJSON: b64u(cred.response.clientDataJSON), label })
      });
      if (!r2.ok) throw new Error('Registration failed (' + r2.status + ')');
      msg('Passkey registered! Returning to Pharos…');
      setTimeout(() => location.replace('/'), 600);
    } else {
      const r1 = await fetch('/api/passkey/login/options', { method: 'POST' });
      if (!r1.ok) throw new Error('Could not start passkey login');
      const opt = await r1.json();
      const cred = await navigator.credentials.get({
        publicKey: { challenge: fromB64u(opt.challenge), rpId: opt.rpId, userVerification: opt.userVerification, timeout: opt.timeout }
      });
      if (!cred) throw new Error('Passkey sign-in cancelled');
      const r2 = await fetch('/api/passkey/login/verify', {
        method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          credentialId: b64u(cred.rawId),
          authenticatorData: b64u(cred.response.authenticatorData),
          clientDataJSON: b64u(cred.response.clientDataJSON),
          signature: b64u(cred.response.signature),
        })
      });
      if (!r2.ok) throw new Error('Passkey verification failed (' + r2.status + ')');
      msg('Signed in! Opening workspace…');
      setTimeout(() => location.replace('/'), 400);
    }
  } catch (e) {
    msg(e instanceof Error ? e.message : String(e));
  }
})();
</script>
</body>
</html>`;
writeFileSync(join(targetDir, 'passkey.html'), passkeyHtml, 'utf8');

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
