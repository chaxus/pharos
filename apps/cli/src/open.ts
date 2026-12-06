/**
 * `agents open [--no-browser]` — request a 60-second single-use magic login URL
 * from the configured Pharos relay, print a scannable Unicode QR code for mobile,
 * and open the URL in the local browser when interactive.
 */
import { spawn } from 'node:child_process';
import { renderUnicodeCompact } from 'uqr';
import { EXIT } from './cli.ts';
import { loadConfig } from './config.ts';

export interface MagicLoginResponse {
  code: string;
  url: string;
  expiresIn: number;
}

export async function requestMagicLogin(
  relayUrl: string,
  creds: { key?: string; deviceToken?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<MagicLoginResponse> {
  const base = relayUrl.trim().replace(/\/+$/, '');
  const headers: Record<string, string> = {};
  if (creds.deviceToken) headers['x-agents-token'] = creds.deviceToken;
  else if (creds.key) headers['x-agents-key'] = creds.key;
  else throw new Error('Missing relay credentials');

  const res = await fetchImpl(`${base}/api/login/magic`, { method: 'POST', headers });
  if (!res.ok) {
    throw new Error(`Relay refused magic login (${res.status})`);
  }
  const data = (await res.json()) as Partial<MagicLoginResponse>;
  if (!data.url || !data.code) throw new Error('Relay returned an invalid magic login payload');
  return { code: data.code, url: data.url, expiresIn: data.expiresIn ?? 60 };
}

export function renderTerminalQr(url: string): string {
  return renderUnicodeCompact(url, { ecc: 'L', border: 1 });
}

function openInBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.unref();
  } catch {
    /* headless / container environments have no browser launcher */
  }
}

export async function openCommand(opts: { noBrowser?: boolean; json?: boolean } = {}): Promise<void> {
  try {
    const config = await loadConfig();
    const magic = await requestMagicLogin(config.url, { key: config.key, deviceToken: config.deviceToken });
    if (opts.json) {
      console.log(JSON.stringify(magic));
      process.exit(EXIT.OK);
    }
    console.log('');
    console.log(renderTerminalQr(magic.url));
    console.log('');
    console.log(`One-time sign-in link (expires in ${magic.expiresIn}s):`);
    console.log(magic.url);
    console.log('');
    if (!opts.noBrowser && process.stdout.isTTY) {
      openInBrowser(magic.url);
    }
    process.exit(EXIT.OK);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(EXIT.ERROR);
  }
}
