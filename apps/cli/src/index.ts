/**
 * The agents device CLI — the only thing you install on a machine.
 *
 * It:
 *   1. dials out to the relay over WSS and reconnects with exponential backoff
 *   2. runs dispatched tasks through SessionHost (Agent SDK), streaming events back
 *   3. applies approval decisions to parked tool calls
 *   4. serves preview requests by fetching 127.0.0.1:<port> locally
 *
 * Config lives in ~/.config/agents/config.json:
 *   { url, key?, deviceToken?, name?, projects?, profiles? }
 * Created interactively on first run; AGENTS_URL / AGENTS_KEY / AGENTS_TOKEN override it.
 * `agents login` (device authorization grant, on deployments that offer GitHub sign-in)
 * writes deviceToken instead of asking for key; either credential connects, token wins if
 * both are present.
 *
 * Note what is *not* in there: anything about permissions, tools or memory. A session
 * dispatched from a phone is an ordinary local session, governed entirely by this machine's
 * own claude configuration — one place to look, whichever way you started the session.
 */
import { hostname } from 'node:os';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import WebSocket from 'ws';
import { CONTROL_VERSION, parseMessage, type CliToRelay, type RelayToCli } from '@alixex/agents-protocol';
import { SessionHost } from './session.ts';
import { resolveProfile, profileSummaries, type Profile } from './profiles.ts';
import { logIndex, logRead, usageStats } from './transcripts.ts';
import {
  EXIT,
  parseArgs,
  helpText,
  version,
  statusReport,
  formatStatus,
  CONFIG_PATH,
  CONFIG_DIR,
  SESSION_STORE_PATH,
  LEGACY_PATHS,
  LAUNCHD_LABEL,
  PLIST_PATH,
  LOG_PATH,
} from './cli.ts';
/**
 * Largest preview response body this can carry back.
 *
 * Bounded by the relay, not by us: a Durable Object WebSocket frame caps at 1 MiB and
 * **silently drops** anything larger. The body rides inside a JSON envelope as base64, which
 * inflates it by a third, so the real ceiling is about (1 MiB − envelope) × ¾.
 *
 * This used to be 8 MiB, which meant anything between here and there was dropped without a
 * word: the browser sat until the 20-second timeout and was then told the device might be
 * offline or the port wrong — while the device was fine and the port was right. Refusing at
 * the true limit turns a misleading hang into an accurate answer.
 */
const TUNNEL_BODY_LIMIT = 750_000;

interface Config {
  url: string;
  /** Shared-secret credential. Either this or deviceToken must be present — never neither. */
  key?: string;
  /** Written by `agents login`. Takes priority over key — see connect(). */
  deviceToken?: string;
  name?: string;
  projects?: string[];
  /** Named provider/model presets offered when dispatching; see profiles.ts. */
  profiles?: Record<string, Profile>;
  // Deliberately no permission settings here. Permissions live in this machine's claude
  // configuration and nowhere else — a second place to configure them is a second place to
  // get them wrong, and the two would disagree the moment either changed.
}

/** Read a JSON file, or null when it is missing or unparseable. */
function readJsonFile<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Write into ~/.config/agents/, creating the directory on first use. */
function writeConfigFile(path: string, value: unknown): void {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

async function loadConfig(): Promise<Config> {
  let cfg: Partial<Config> = readJsonFile<Partial<Config>>(CONFIG_PATH) ?? {};

  // Machine set up before the rename: take the old file once, write it to the
  // new location and say so. Nothing is deleted — a downgrade still works.
  if (!cfg.url) {
    const legacy = readJsonFile<Partial<Config>>(LEGACY_PATHS.config);
    if (legacy?.url) {
      cfg = legacy;
      writeConfigFile(CONFIG_PATH, legacy);
      console.log(`Migrated ${LEGACY_PATHS.config} → ${CONFIG_PATH} (the old file is left in place, unused)`);
    }
  }
  if (process.env.AGENTS_URL) cfg.url = process.env.AGENTS_URL;
  if (process.env.AGENTS_KEY) cfg.key = process.env.AGENTS_KEY;
  if (process.env.AGENTS_TOKEN) cfg.deviceToken = process.env.AGENTS_TOKEN;

  if (!cfg.url || (!cfg.key && !cfg.deviceToken)) {
    // Never prompt where nobody can answer. Under launchd stdin is /dev/null,
    // and a script or another agent has no one at the keyboard either: asking
    // there does not fail, it hangs forever ("connected but gets no tasks").
    if (!process.stdin.isTTY) {
      console.error(
        `Not configured and stdin is not a terminal, so there is nobody to ask.\n` +
          `Set AGENTS_URL and AGENTS_KEY (or AGENTS_TOKEN) in the environment, or run \`agents\` — ` +
          `or \`agents login\`, on a deployment that offers it — once interactively to write ${CONFIG_PATH}.`,
      );
      process.exit(EXIT.CONFIG);
    }
    console.log(`agents first-run setup (writes ${CONFIG_PATH})`);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    cfg.url = cfg.url || (await rl.question('Relay URL (e.g. https://agents.xxx.workers.dev): ')).trim();
    // Only ask for a key if login hasn't already supplied a device token — asking here for
    // something `agents login` already solved would be the tool contradicting itself.
    if (!cfg.key && !cfg.deviceToken) {
      cfg.key = (await rl.question('Access key (AGENTS_KEY): ')).trim();
    }
    rl.close();
    if (!cfg.url || (!cfg.key && !cfg.deviceToken)) {
      console.error('A relay URL and either an access key or a device token are required');
      process.exit(EXIT.CONFIG);
    }
    writeConfigFile(CONFIG_PATH, cfg);
    console.log(`Saved ${CONFIG_PATH} (add a "projects" array there to offer directories in the web UI)`);
  }
  return cfg as Config;
}

// ── Background service (launchd): `agents install` / `agents uninstall` ────
// When your only other device is a phone, this has to stay up on its own:
// start at login, restart on crash, independent of any terminal session.
// The paths live in cli.ts so `agents status` reports the same ones.

function installDaemon(): void {
  const cliDir = dirname(dirname(fileURLToPath(import.meta.url))); // src/.. = apps/cli
  // Two hard-won details, both specific to launchd:
  // 1. No npx: stdin is /dev/null there, so the moment npx wants to prompt or
  //    resolve something it hangs forever. Bake in the absolute path of the
  //    node that ran the install (Node >= 23 runs TS directly) — no PATH lookup.
  // 2. Pipe through tee rather than StandardOutPath: Node block-buffers when
  //    stdout is a file, so the log stays empty; a pipe is line-buffered.
  const nodeBin = process.execPath;
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key><array>
    <string>/bin/zsh</string><string>-c</string>
    <string>cd "${cliDir}" &amp;&amp; "${nodeBin}" src/index.ts 2&gt;&amp;1 | tee -a "${LOG_PATH}"</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
`;
  mkdirSync(dirname(PLIST_PATH), { recursive: true });
  writeFileSync(PLIST_PATH, plist);
  const uid = process.getuid?.() ?? 501;
  try {
    execSync(`launchctl bootout gui/${uid}/${LAUNCHD_LABEL}`, { stdio: 'ignore' });
  } catch {
    /* not installed before — fine */
  }
  execSync(`launchctl bootstrap gui/${uid} ${PLIST_PATH}`, { stdio: 'inherit' });
  console.log(`Installed ${LAUNCHD_LABEL} (starts at login, restarts on crash)`);
  console.log(`Log: ${LOG_PATH}`);
  console.log(`Uninstall: agents uninstall — restart: launchctl kickstart -k gui/${uid}/${LAUNCHD_LABEL}`);
}

function uninstallDaemon(): void {
  const uid = process.getuid?.() ?? 501;
  try {
    execSync(`launchctl bootout gui/${uid}/${LAUNCHD_LABEL}`, { stdio: 'ignore' });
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

// ── `agents login`: device authorization grant (RFC 8628) ──────────────────
// The device (this CLI) never sees a GitHub credential. It gets a short code, a human
// approves it somewhere already signed in, and the device redeems a long code it held
// privately the whole time for a token of its own. See the relay's api.ts for the other
// half of this exchange, and changelog/2026-08-09-github-login-cli-pairing.md for why.

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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

async function loginCommand(): Promise<void> {
  let cfg: Partial<Config> = readJsonFile<Partial<Config>>(CONFIG_PATH) ?? {};
  if (process.env.AGENTS_URL) cfg.url = process.env.AGENTS_URL;

  if (!cfg.url) {
    if (!process.stdin.isTTY) {
      console.error(`No relay URL configured and stdin is not a terminal.\nSet AGENTS_URL, or run \`agents\` once interactively first.`);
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
    await sleep(intervalMs);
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

// ── Dispatch ──────────────────────────────────────────────────────────────
// Everything except `run` answers and exits, so scripts can ask questions
// (is it configured? is the service installed?) without starting an agent.
const args = parseArgs(process.argv.slice(2));
if (!args) {
  console.error(`Unrecognised arguments: ${process.argv.slice(2).join(' ')}\nTry \`agents help\`.`);
  process.exit(EXIT.CONFIG);
}
switch (args.command) {
  case 'help':
    console.log(helpText());
    process.exit(EXIT.OK);
  case 'version':
    console.log(version());
    process.exit(EXIT.OK);
  case 'status': {
    const report = statusReport();
    console.log(args.json ? JSON.stringify(report, null, 2) : formatStatus(report));
    // Not configured is a real answer, not a crash — but scripts should be able
    // to branch on it without parsing anything.
    process.exit(report.configured ? EXIT.OK : EXIT.CONFIG);
  }
  case 'install':
    installDaemon();
    process.exit(EXIT.OK);
  case 'uninstall':
    uninstallDaemon();
    process.exit(EXIT.OK);
  case 'login':
    // Every path through loginCommand() ends in process.exit() — success, a rejected/expired
    // code, or a network error are all reported and exited from inside it, never returned.
    await loginCommand();
    process.exit(EXIT.ERROR); // unreachable in practice; here so a future bug fails loud, not by falling into loadConfig()
  case 'run':
    break; // fall through to the agent loop below
}

const config = await loadConfig();
const DEVICE_ID = hostname();
const DEVICE_NAME = config.name || DEVICE_ID.replace(/\.local$/, '');
const sessions = new Map<string, SessionHost>();

// ── Session map on disk: agents session → SDK session, so a restart can resume ──
// The conversation itself already lives under ~/.claude; all we persist is the key.
const SESS_STORE_LIMIT = 200;

interface StoredSession {
  cwd: string;
  sdkSessionId?: string;
  updatedAt: number;
  /** Remembered so a revived session resumes against the same provider it started on. */
  profile?: string;
}

const sessStore: Record<string, StoredSession> = (() => {
  // Same migration as the config: read the new path, else the pre-rename one,
  // so sessions started before the rename can still be resumed.
  const raw =
    readJsonFile<Record<string, StoredSession>>(SESSION_STORE_PATH) ??
    readJsonFile<Record<string, StoredSession>>(LEGACY_PATHS.sessions);
  if (!raw) return {};
  // Keep only the most recent, so the file can't grow without bound
  const entries = Object.entries(raw)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, SESS_STORE_LIMIT);
  return Object.fromEntries(entries);
})();

function saveSessStore(): void {
  try {
    writeConfigFile(SESSION_STORE_PATH, sessStore);
  } catch (e) {
    console.warn('Failed to persist the session map:', e instanceof Error ? e.message : e);
  }
}

/** Build a session host — used both for new sessions and for reviving old ones. */
function makeHost(sessionId: string, cwd: string, initialSdkSessionId?: string, profile?: string): SessionHost {
  const host = new SessionHost({
    sessionId,
    cwd,
    initialSdkSessionId,
    // Resolved once, here, so a profile deleted from the config mid-session fails loudly
    // at dispatch rather than silently changing provider on the next turn.
    ...(profile ? resolveProfile(config.profiles, profile) : {}),
    emit: (event) => up({ t: 'sess.event', sessionId, cwd, event }),
    onSdkSession: (sdkSessionId) => {
      sessStore[sessionId] = { cwd, sdkSessionId, updatedAt: Date.now(), profile };
      saveSessStore();
    },
  });
  sessions.set(sessionId, host);
  return host;
}

/** Return the live host, reviving from the on-disk map if needed; null when truly unknown. */
function findHost(sessionId: string): SessionHost | null {
  const live = sessions.get(sessionId);
  if (live) return live;
  const stored = sessStore[sessionId];
  if (!stored) return null;
  console.log(
    `Reviving session [${sessionId.slice(0, 8)}] ${stored.cwd} (resume ${stored.sdkSessionId?.slice(0, 8) ?? 'none'})` +
      (stored.profile ? ` profile=${stored.profile}` : ''),
  );
  return makeHost(sessionId, stored.cwd, stored.sdkSessionId, stored.profile);
}

let ws: WebSocket | null = null;
let backoff = 1000;
let heartbeat: ReturnType<typeof setInterval> | null = null;

function connect(): void {
  const base = config.url.replace(/^http/, 'ws').replace(/\/$/, '');
  // Key or token goes in a header, not the query string: URLs end up in request logs.
  // Token wins when both are set — a login supersedes the shared key it followed, and the
  // relay derives deviceId from the token record rather than trusting the query string here.
  const q = new URLSearchParams({ role: 'cli', device: DEVICE_ID, name: DEVICE_NAME });
  const headers = config.deviceToken ? { 'x-agents-token': config.deviceToken } : { 'x-agents-key': config.key! };
  const sock = new WebSocket(`${base}/ws?${q}`, { headers });
  ws = sock;

  sock.on('open', () => {
    backoff = 1000;
    console.log(`Connected to ${config.url} as ${DEVICE_NAME}`);
    up({
      t: 'cli.hello',
      name: DEVICE_NAME,
      projects: config.projects ?? [],
      profiles: profileSummaries(config.profiles),
      v: CONTROL_VERSION,
    });
    // NATs and proxies drop idle sockets; protocol-level pings keep it alive
    // (Cloudflare answers pong itself, without waking the DO)
    heartbeat = setInterval(() => sock.ping(), 30_000);
  });
  sock.on('message', (raw) => {
    const msg = parseMessage<RelayToCli>(raw.toString());
    if (msg) void handle(msg);
  });
  // A rejected key is a configuration mistake, not a blip. Retrying it forever would
  // never succeed, would hide the real problem behind "disconnected, retrying…", and —
  // if the URL belongs to somebody else's deployment — would quietly hammer a stranger's
  // relay every 30 seconds for as long as the machine is on.
  let rejected = false;
  sock.on('unexpected-response', (_req, res) => {
    if (res.statusCode !== 401 && res.statusCode !== 403) return;
    rejected = true;
    console.error(`The relay at ${config.url} rejected this access key (HTTP ${res.statusCode}). Not retrying.`);
    console.error(`  Check "key" in ${CONFIG_PATH} against the AGENTS_KEY that relay was deployed with.`);
    console.error(`  If that URL is not your own deployment, deploy your own — every user runs their own relay.`);
  });

  sock.on('close', (code) => {
    if (heartbeat) clearInterval(heartbeat);
    if (rejected) return;
    if (code === 1012) console.log('Replaced by a newer connection (same device started twice?); not reconnecting');
    else {
      console.warn(`Disconnected from the relay; retrying in ${backoff}ms…`);
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 30_000);
    }
  });
  // The handshake failure is reported by 'unexpected-response' above; this would only
  // repeat it as a bare "Unexpected server response: 401".
  sock.on('error', (e) => {
    if (!rejected) console.error('Connection error:', e.message);
  });
}

/** Report a session that could not start or continue, so the page stops spinning. */
function failSession(sessionId: string, cwd: string, detail: string): void {
  console.error(`Session [${sessionId.slice(0, 8)}] failed: ${detail}`);
  up({
    t: 'sess.event',
    sessionId,
    cwd,
    event: { kind: 'status', status: 'error', detail, ts: Date.now() },
  });
}

async function handle(msg: RelayToCli): Promise<void> {
  switch (msg.t) {
    case 'task.new': {
      try {
        // Resolve before recording anything: a bad profile must not leave a half-created
        // session behind that the phone can keep messaging.
        const host = makeHost(msg.sessionId, msg.cwd, undefined, msg.profile);
        sessStore[msg.sessionId] = { cwd: msg.cwd, updatedAt: Date.now(), profile: msg.profile };
        saveSessStore();
        console.log(
          `New task [${msg.sessionId.slice(0, 8)}] ${msg.cwd}` +
            (msg.profile ? ` (profile ${msg.profile})` : '') +
            `: ${msg.prompt.slice(0, 60)}`,
        );
        host.enqueue(msg.prompt);
      } catch (e) {
        sessions.delete(msg.sessionId);
        failSession(msg.sessionId, msg.cwd, e instanceof Error ? e.message : String(e));
      }
      break;
    }
    case 'task.msg': {
      let host: SessionHost | null = null;
      try {
        host = findHost(msg.sessionId);
      } catch (e) {
        failSession(msg.sessionId, '', e instanceof Error ? e.message : String(e));
        break;
      }
      if (host) host.enqueue(msg.prompt);
      else failSession(msg.sessionId, '', 'This session is no longer known on the device; start a new task');
      break;
    }
    case 'task.stop':
      await sessions.get(msg.sessionId)?.stop();
      break;
    case 'perm.decision':
      // No revival here: approvals only ever live in memory, so a restart clears them
      sessions.get(msg.sessionId)?.decide(msg.requestId, msg.allow);
      break;
    case 'http.req':
      void tunnel(msg);
      break;
    case 'dev.req':
      void deviceQuery(msg);
      break;
    case 'ping':
      up({ t: 'pong' });
      break;
  }
}

/**
 * Answer a log or token-stats query against the agent's own transcripts.
 *
 * Failures come back as a `dev.res` carrying an error rather than as a thrown
 * exception, because the browser is sitting on a pending request either way and a
 * silent drop would leave it spinning forever.
 */
async function deviceQuery(msg: Extract<RelayToCli, { t: 'dev.req' }>): Promise<void> {
  try {
    let res;
    switch (msg.req.k) {
      case 'log.index': {
        // Session ids agents started, so the list can mark them apart from local runs.
        const known = new Set(
          Object.values(sessStore)
            .map((s) => s.sdkSessionId)
            .filter((id): id is string => Boolean(id)),
        );
        res = await logIndex(msg.req.limit, known);
        break;
      }
      case 'log.read':
        res = await logRead(msg.req.path, msg.req.cursor);
        break;
      case 'usage.stats':
        res = await usageStats(msg.req.sinceDays);
        break;
    }
    up({ t: 'dev.res', reqId: msg.reqId, res });
  } catch (e) {
    up({
      t: 'dev.res',
      reqId: msg.reqId,
      res: { k: 'error', message: e instanceof Error ? e.message : String(e) },
    });
  }
}

/** Preview tunnel: fetch the local dev server on the browser's behalf. */
async function tunnel(msg: Extract<RelayToCli, { t: 'http.req' }>): Promise<void> {
  const respond = (status: number, headers: Record<string, string>, body: Uint8Array) =>
    up({ t: 'http.res', reqId: msg.reqId, status, headers, bodyB64: Buffer.from(body).toString('base64') });
  try {
    const init: RequestInit = {
      method: msg.method,
      headers: msg.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    };
    if (msg.bodyB64 && msg.method !== 'GET' && msg.method !== 'HEAD') {
      init.body = Buffer.from(msg.bodyB64, 'base64');
    }
    const res = await fetch(`http://127.0.0.1:${msg.port}${msg.path}`, init);
    const body = new Uint8Array(await res.arrayBuffer());
    if (body.length > TUNNEL_BODY_LIMIT) {
      // Say what actually happened and what it applies to. "Too large" alone reads as a bug
      // in the page; naming the path and the ceiling makes it obvious this is the tunnel's
      // limit and which asset tripped it.
      const kb = Math.round(body.length / 1024);
      const capKb = Math.round(TUNNEL_BODY_LIMIT / 1024);
      return respond(
        502,
        { 'content-type': 'text/plain; charset=utf-8' },
        new TextEncoder().encode(
          `Preview tunnel: ${msg.path} is ${kb} KB, over the ${capKb} KB per-response limit.\n` +
            `The relay carries each response in a single WebSocket frame, which caps at 1 MiB.\n` +
            `Dev-server code and styles fit; large media does not — open it directly on the machine.`,
        ),
      );
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    respond(res.status, headers, body);
  } catch (e) {
    respond(
      502,
      { 'content-type': 'text/plain; charset=utf-8' },
      new TextEncoder().encode(`Could not reach local port ${msg.port}: ${e instanceof Error ? e.message : e}`),
    );
  }
}

function up(msg: CliToRelay): void {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

connect();
console.log(`agents CLI started as ${DEVICE_NAME} (${DEVICE_ID})`);
