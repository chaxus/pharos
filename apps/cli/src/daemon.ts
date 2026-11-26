/**
 * Background service: `agents install` / `agents uninstall`.
 *
 * When your only other device is a phone, this has to stay up on its own: start at login,
 * restart on crash, independent of any terminal session. macOS → launchd; Linux → systemd
 * user unit (same shape as Noop's `noop install`).
 */
import { writeFileSync, mkdirSync, unlinkSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { LAUNCHD_LABEL, PLIST_PATH, UNIT_NAME, UNIT_PATH, LOG_PATH } from './cli.ts';

const uid = (): number => process.getuid?.() ?? 501;

/**
 * The plist `agents install` writes on macOS, as a pure function of its inputs.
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

/** systemd user unit for Linux — same absolute-node + bin/agents.js + tee rules as the plist. */
export function unitFor(cliDir: string, nodeBin: string, logPath: string): string {
  const entry = join(cliDir, 'bin', 'agents.js');
  // Escape for systemd Environment/ExecStart: backslash and quotes in paths are rare; keep simple.
  const shell = `cd "${cliDir}" && "${nodeBin}" "${entry}" 2>&1 | tee -a "${logPath}"`;
  return `[Unit]
Description=agents relay CLI
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/bin/bash -c '${shell.replace(/'/g, `'\\''`)}'
Restart=always
RestartSec=10
KillMode=mixed
TimeoutStopSec=90min

[Install]
WantedBy=default.target
`;
}

function packageRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url))); // src/.. or dist/.. = the package root
}

function installLaunchd(): void {
  const cliDir = packageRoot();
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

function uninstallLaunchd(): void {
  try {
    execSync(`launchctl bootout gui/${uid()}/${LAUNCHD_LABEL}`, { stdio: 'ignore' });
  } catch {
    /* not running */
  }
  try {
    if (existsSync(PLIST_PATH)) unlinkSync(PLIST_PATH);
  } catch {
    /* ignore */
  }
  console.log('Background service removed');
}

function installSystemd(): void {
  const cliDir = packageRoot();
  const unit = unitFor(cliDir, process.execPath, LOG_PATH);
  mkdirSync(dirname(UNIT_PATH), { recursive: true });
  writeFileSync(UNIT_PATH, unit);
  execSync('systemctl --user daemon-reload', { stdio: 'inherit' });
  execSync(`systemctl --user enable --now ${UNIT_NAME}.service`, { stdio: 'inherit' });
  try {
    execSync(`loginctl enable-linger ${process.env.USER ?? ''}`, { stdio: 'ignore' });
  } catch {
    /* linger needs privileges on some hosts — service still works while logged in */
  }
  console.log(`Installed systemd user unit ${UNIT_NAME}.service`);
  console.log(`Log: ${LOG_PATH}  (or: journalctl --user -u ${UNIT_NAME} -f)`);
  console.log(`Uninstall: agents uninstall`);
}

function uninstallSystemd(): void {
  try {
    execSync(`systemctl --user disable --now ${UNIT_NAME}.service`, { stdio: 'ignore' });
  } catch {
    /* not installed */
  }
  try {
    execSync('systemctl --user daemon-reload', { stdio: 'ignore' });
  } catch {
    /* ignore */
  }
  try {
    if (existsSync(UNIT_PATH)) unlinkSync(UNIT_PATH);
  } catch {
    /* ignore */
  }
  console.log('Background service removed');
}

export function installDaemon(): void {
  if (process.platform === 'linux') {
    installSystemd();
    return;
  }
  if (process.platform === 'darwin') {
    installLaunchd();
    return;
  }
  throw new Error(`agents install: no background service on ${process.platform}`);
}

export function uninstallDaemon(): void {
  if (process.platform === 'linux') {
    uninstallSystemd();
    return;
  }
  if (process.platform === 'darwin') {
    uninstallLaunchd();
    return;
  }
  console.log(`Nothing to uninstall on ${process.platform}`);
}
