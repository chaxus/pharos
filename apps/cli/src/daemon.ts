/**
 * Background service (launchd): `agents install` / `agents uninstall`.
 *
 * When your only other device is a phone, this has to stay up on its own: start at login,
 * restart on crash, independent of any terminal session. The paths live in cli.ts so
 * `agents status` reports the same ones.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { LAUNCHD_LABEL, PLIST_PATH, LOG_PATH } from './cli.ts';

const uid = (): number => process.getuid?.() ?? 501;

/**
 * The plist `agents install` writes, as a pure function of its inputs.
 *
 * Separate from installDaemon so it can be asserted without launchd, a real HOME or a
 * subprocess — the same reason `statusReport` takes its paths as arguments. Every mistake
 * this file can make is invisible until a service silently fails to start hours later.
 *
 * Three hard-won details, the first two specific to launchd:
 * 1. No npx: stdin is /dev/null there, so the moment npx wants to prompt or resolve
 *    something it hangs forever. Bake in the absolute path of the node that ran the
 *    install — no PATH lookup.
 * 2. Pipe through tee rather than StandardOutPath: Node block-buffers when stdout is a
 *    file, so the log stays empty; a pipe is line-buffered.
 * 3. Launch `bin/agents.js`, never `src/index.ts`. Under an npm install this package lives
 *    in node_modules, where Node refuses to strip types at all — the service would have died
 *    on startup complaining about type stripping. bin/agents.js is the one place that knows
 *    whether to load the build or the source, so the service goes through it rather than
 *    keeping a second, quietly different answer.
 */
export function plistFor(cliDir: string, nodeBin: string, logPath: string): string {
  const entry = join(cliDir, 'bin', 'agents.js');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>/bin/zsh</string><string>-c</string>
    <string>cd "${cliDir}" &amp;&amp; "${nodeBin}" "${entry}" 2&gt;&amp;1 | tee -a "${logPath}"</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
`;
}

export function installDaemon(): void {
  const cliDir = dirname(dirname(fileURLToPath(import.meta.url))); // src/.. or dist/.. = the package root
  const plist = plistFor(cliDir, process.execPath, LOG_PATH);
  mkdirSync(dirname(PLIST_PATH), { recursive: true });
  writeFileSync(PLIST_PATH, plist);
  try {
    execSync(`launchctl bootout gui/${uid()}/${LAUNCHD_LABEL}`, { stdio: 'ignore' });
  } catch {
    /* not installed before — fine */
  }
  execSync(`launchctl bootstrap gui/${uid()} ${PLIST_PATH}`, { stdio: 'inherit' });
  console.log(`Installed ${LAUNCHD_LABEL} (starts at login, restarts on crash)`);
  console.log(`Log: ${LOG_PATH}`);
  console.log(`Uninstall: agents uninstall — restart: launchctl kickstart -k gui/${uid()}/${LAUNCHD_LABEL}`);
}

export function uninstallDaemon(): void {
  try {
    execSync(`launchctl bootout gui/${uid()}/${LAUNCHD_LABEL}`, { stdio: 'ignore' });
  } catch {
    /* not running */
  }
  try {
    execSync(`rm -f ${PLIST_PATH}`);
  } catch {
    /* ignore */
  }
  console.log('Background service removed');
}
