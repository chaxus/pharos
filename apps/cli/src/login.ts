/**
 * `agents login`: device authorization grant (RFC 8628).
 *
 * The device (this CLI) never sees a GitHub credential. It gets a short code, a human
 * approves it somewhere already signed in, and the device redeems a long code it held
 * privately the whole time for a token of its own. See the relay's api.ts for the other
 * half of this exchange, and
 * notes/implemented/feature/2026-08-09-github-login-cli-pairing.md for why.
 *
 * Every path out of loginCommand() ends in process.exit(): success, a rejected or expired
 * code, and a network error are all reported and exited from here, never returned.
 */
import { hostname } from 'node:os';
import { execSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { delay } from 'ranuts/utils';
import { EXIT, CONFIG_PATH } from './cli.ts';
import { type Config, readJsonFile, writeConfigFile } from './config.ts';

/**
 * Best-effort only. Headless machines, SSH sessions and CI have no handler for this and
 * that's fine — the link printed to stdout is the real fallback, not this.
 */
function tryOpenBrowser(url: string): void {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  try {
    execSync(`${cmd} ${JSON.stringify(url)}`, { stdio: 'ignore' });
  } catch {
    /* no browser handler here — the printed link is what the person actually uses */
  }
}

interface DeviceCodeStart {
  deviceCode: string;
  userCode: string;
  verifyUrl: string;
  interval: number;
  expiresIn: number;
}

export async function loginCommand(): Promise<void> {
  const cfg: Partial<Config> = readJsonFile<Partial<Config>>(CONFIG_PATH) ?? {};
  if (process.env.AGENTS_URL) cfg.url = process.env.AGENTS_URL;

  if (!cfg.url) {
    if (!process.stdin.isTTY) {
      console.error(
        `No relay URL configured and stdin is not a terminal.\nSet AGENTS_URL, or run \`agents\` once interactively first.`,
      );
      process.exit(EXIT.CONFIG);
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    cfg.url = (await rl.question('Relay URL (e.g. https://agents.example.com): ')).trim();
    rl.close();
    if (!cfg.url) {
      console.error('A relay URL is required');
      process.exit(EXIT.CONFIG);
    }
  }

  const base = cfg.url.replace(/\/$/, '');
  const deviceName = cfg.name || hostname().replace(/\.local$/, '');

  const startRes = await fetch(`${base}/api/device/code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: deviceName }),
  });
  if (!startRes.ok) {
    // 429 here means this machine's IP has been flooding the endpoint, not a config problem —
    // worth naming, since "pairing failed" alone would send someone straight to their firewall.
    const why = startRes.status === 429 ? ' (too many attempts from this network — wait and retry)' : '';
    console.error(`Could not start pairing: ${startRes.status}${why}. Is the relay URL right?`);
    process.exit(EXIT.ERROR);
  }
  const start = (await startRes.json()) as DeviceCodeStart;

  console.log(`\nApprove "${deviceName}" here:\n\n  ${start.verifyUrl}\n`);
  console.log(`(code: ${start.userCode} — shown on the approval page too, just for cross-checking)`);
  tryOpenBrowser(start.verifyUrl);
  console.log(`\nWaiting for approval (expires in ${Math.round(start.expiresIn / 60)} min)…`);

  const deadline = Date.now() + start.expiresIn * 1000;
  const intervalMs = Math.max(start.interval, 1) * 1000;

  while (Date.now() < deadline) {
    await delay(intervalMs);
    const tokenRes = await fetch(`${base}/api/device/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceCode: start.deviceCode }),
    });
    if (tokenRes.status === 202) continue; // still waiting on a human — not a failure, see api.ts

    if (tokenRes.status === 200) {
      const claimed = (await tokenRes.json()) as { token: string; deviceId: string; userId: string };
      // deviceToken added, key left alone rather than deleted: switching back to the shared
      // key (or a different login) later is then a config edit, not a re-run of setup.
      const next: Partial<Config> = { ...cfg, deviceToken: claimed.token };
      writeConfigFile(CONFIG_PATH, next);
      console.log(`\nLinked to ${claimed.userId}.`);
      console.log(`Saved ${CONFIG_PATH} — run \`agents\` to connect.`);
      process.exit(EXIT.OK);
    }

    const body = (await tokenRes.json().catch(() => ({}))) as { status?: string; error?: string };
    console.error(`\nPairing did not succeed: ${body.error ?? body.status ?? tokenRes.status}`);
    process.exit(EXIT.ERROR);
  }
  console.error('\nCode expired before it was approved. Run `agents login` again.');
  process.exit(EXIT.ERROR);
}
