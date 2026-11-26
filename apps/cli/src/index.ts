/**
 * The agents device CLI — the only thing you install on a machine.
 *
 * It:
 *   1. dials out to the relay over WSS and reconnects with exponential backoff
 *   2. runs dispatched tasks through SessionHost (Agent SDK), streaming events back
 *   3. applies approval decisions to parked tool calls
 *   4. serves preview requests by fetching 127.0.0.1:<port> locally
 *
 * This file owns the connection and the dispatch of relay messages. Configuration lives in
 * config.ts, the launchd service in daemon.ts, device pairing in login.ts, and the preview
 * tunnel in tunnel.ts — each reachable without opening a socket.
 */
import { hostname, homedir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import {
  CONTROL_VERSION,
  parseMessage,
  type CliToRelay,
  type HarnessSummary,
  type RelayToCli,
} from '@alixex/agents-protocol';
import { SessionHost } from './session.ts';
import { AcpSessionHost, acpCapabilities, type AcpHarness } from './acp.ts';
import { resolveProfile, profileSummaries } from './profiles.ts';
import { loadConfig, readJsonFile, writeConfigFile } from './config.ts';
import { installDaemon, uninstallDaemon } from './daemon.ts';
import { loginCommand } from './login.ts';
import { tunnel } from './tunnel.ts';
import { startHeartbeat } from './heartbeat.ts';
import { fleetInit, goalDispatchPrompt, loadFleetConfig } from './fleet/home.ts';
import { startFleetRuntime } from './fleet/boot.ts';
import { runFleetCommand } from './fleet/commands.ts';
import { mirrorChoiceEvent } from './fleet/mirror-choice.ts';
import { leaseClaimFrame } from './fleet/claim.ts';
import { handleDeviceQuery } from './device-query.ts';
import {
  EXIT,
  parseArgs,
  helpText,
  version,
  statusReport,
  formatStatus,
  CONFIG_PATH,
  SESSION_STORE_PATH,
  LEGACY_PATHS,
} from './cli.ts';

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
  case 'fleet-init': {
    const result = fleetInit();
    if (!result.ok) {
      console.error(result.reason);
      process.exit(EXIT.CONFIG);
    }
    console.log(
      result.created
        ? `Fleet seeded at ${result.home} (autonomy: onboarding). Raise the level in config.json when ready.`
        : `Fleet already present at ${result.home}.`,
    );
    process.exit(EXIT.OK);
  }
  case 'doctor':
  case 'tick':
  case 'add':
  case 'decide':
    await runFleetCommand(args.command, { json: args.json, rest: args.rest });
    break; // runFleetCommand exits; keep the arm exhaustive for the typechecker
  case 'install':
    installDaemon();
    process.exit(EXIT.OK);
  case 'uninstall':
    uninstallDaemon();
    process.exit(EXIT.OK);
  case 'login':
    await loginCommand();
    process.exit(EXIT.ERROR); // unreachable in practice; here so a future bug fails loud, not by falling into loadConfig()
  case 'run':
    break; // fall through to the agent loop below
}

const config = await loadConfig();
const DEVICE_ID = hostname();
const DEVICE_NAME = config.name || DEVICE_ID.replace(/\.local$/, '');
/**
 * Both host kinds answer the same three calls, so the device never branches on harness after
 * dispatch. Only AcpSessionHost owns a subprocess, hence the optional disposer.
 */
type Host = Pick<SessionHost, 'enqueue' | 'decide' | 'answerChoice' | 'ignoreChoice' | 'stop'> & {
  dispose?: () => Promise<void>;
};
const sessions = new Map<string, Host>();

// ── Session map on disk: agents session → SDK session, so a restart can resume ──
// The conversation itself already lives under ~/.claude; all we persist is the key.
const SESS_STORE_LIMIT = 200;

interface StoredSession {
  cwd: string;
  sdkSessionId?: string;
  updatedAt: number;
  /** Remembered so a revived session resumes against the same provider it started on. */
  profile?: string;
  /** Remembered so a revived session goes back to the same harness; absent = the built-in host. */
  harness?: string;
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
    .toSorted((a, b) => b[1].updatedAt - a[1].updatedAt)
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

/**
 * Advertise what this device can dispatch to: the built-in Claude host, then each configured
 * ACP harness (magpie-style: codex-acp, claude-agent-acp, …). Names and labels only —
 * launch commands and credentials stay here. The console must pick one; there is no silent default.
 */
function harnessSummaries(harnesses: Record<string, AcpHarness> | undefined): HarnessSummary[] {
  return [
    {
      name: 'claude',
      label: 'Claude Code',
      kind: 'claude' as const,
      capabilities: { resume: true, approvals: true, toolActivity: true, usage: true, thinking: true, plan: true },
    },
    ...Object.entries(harnesses ?? {}).map(([name, h]) => ({
      name,
      label: h.label || name,
      kind: 'acp' as const,
      capabilities: acpCapabilities(h),
    })),
  ];
}

/**
 * Resolve a dispatched harness name to its ACP config, or null for the built-in Claude host.
 *
 * A missing name is an error — never fall back to Claude. Unknown names throw for the same
 * reason an unknown profile does: silently running on a different harness is noticed too late.
 */
function resolveHarness(name: string | undefined): AcpHarness | null {
  if (!name?.trim()) {
    throw new Error('No agent selected. Pick a harness on the phone (Claude Code, Codex, …) before dispatching.');
  }
  if (name === 'claude') return null;
  const harness = config.harnesses?.[name];
  if (!harness) {
    const known = ['claude', ...Object.keys(config.harnesses ?? {})];
    throw new Error(`Unknown harness "${name}" on this device. Known: ${known.join(', ')}`);
  }
  return harness;
}

/**
 * Expand a leading `~` to this device's home directory.
 *
 * The dispatch cwd is free-typed on the phone, and `~/Desktop/agents` is the obvious thing
 * to type. `spawn()` does no shell expansion, so a literal `~` reaches the OS as a directory
 * named "~" and the SDK subprocess dies with ENOENT. Only the device knows its own HOME, so
 * the expansion belongs here, not in the browser. Idempotent: an already-absolute path is
 * returned unchanged, so this is safe to run again on a revived session's stored cwd.
 */
function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

/** Build a session host — used both for new sessions and for reviving old ones. */
function makeHost(
  sessionId: string,
  cwdInput: string,
  initialSdkSessionId?: string,
  profile?: string,
  harnessName?: string,
  revived = false,
): Host {
  const cwd = expandHome(cwdInput);
  const harness = resolveHarness(harnessName);
  if (harness) {
    const acp = new AcpSessionHost({
      sessionId,
      cwd,
      harness,
      revived,
      emit: (event) => up({ t: 'sess.event', sessionId, cwd, event }),
    });
    sessions.set(sessionId, acp);
    return acp;
  }
  const host = new SessionHost({
    sessionId,
    cwd,
    initialSdkSessionId,
    // Resolved once, here, so a profile deleted from the config mid-session fails loudly
    // at dispatch rather than silently changing provider on the next turn.
    ...(profile ? resolveProfile(config.profiles, profile) : {}),
    // Fleet gates + graduated auto-choice. Re-read so a mid-run config edit applies.
    fleet: loadFleetConfig(),
    emit: (event) => {
      mirrorChoiceEvent(sessionId, event);
      up({ t: 'sess.event', sessionId, cwd, event });
    },
    onSdkSession: (sdkSessionId) => {
      sessStore[sessionId] = { cwd, sdkSessionId, updatedAt: Date.now(), profile, harness: harnessName };
      saveSessStore();
    },
  });
  sessions.set(sessionId, host);
  return host;
}

/** Return the live host, reviving from the on-disk map if needed; null when truly unknown. */
function findHost(sessionId: string): Host | null {
  const live = sessions.get(sessionId);
  if (live) return live;
  const stored = sessStore[sessionId];
  if (!stored) return null;
  console.log(
    `Reviving session [${sessionId.slice(0, 8)}] ${stored.cwd} (resume ${stored.sdkSessionId?.slice(0, 8) ?? 'none'})` +
      (stored.profile ? ` profile=${stored.profile}` : ''),
  );
  // Sessions started before harness was required resume on Claude Code; new dispatches must pick.
  return makeHost(sessionId, stored.cwd, stored.sdkSessionId, stored.profile, stored.harness ?? 'claude', true);
}

let ws: WebSocket | null = null;
let backoff = 1000;
/** Stops the liveness ping for the current socket; see heartbeat.ts. */
let stopHeartbeat: (() => void) | null = null;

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
      harnesses: harnessSummaries(config.harnesses),
      v: CONTROL_VERSION,
    });
    // NATs and proxies drop idle sockets; protocol-level pings keep it alive (Cloudflare
    // answers pong itself, without waking the DO) — and an unanswered one now tears the
    // socket down, because a proxy can leave it open with nothing behind it. See heartbeat.ts.
    stopHeartbeat = startHeartbeat(sock);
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
    stopHeartbeat?.();
    stopHeartbeat = null;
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
      // Canonicalise the free-typed path once, so the stored session, the logs and the
      // revive-from-disk path all agree on an absolute cwd (the phone may send `~/…`).
      const cwd = expandHome(msg.cwd);
      try {
        if (!msg.harness?.trim()) {
          throw new Error('No agent selected. Pick a harness on the phone (Claude Code, Codex, …) before dispatching.');
        }
        // Resolve before recording anything: a bad profile / harness must not leave a
        // half-created session behind that the phone can keep messaging.
        const host = makeHost(msg.sessionId, cwd, undefined, msg.profile, msg.harness);
        sessStore[msg.sessionId] = {
          cwd,
          updatedAt: Date.now(),
          profile: msg.profile,
          harness: msg.harness,
        };
        saveSessStore();
        const prompt = msg.goal ? goalDispatchPrompt(msg.prompt) : msg.prompt;
        console.log(
          `New ${msg.goal ? 'goal' : 'task'} [${msg.sessionId.slice(0, 8)}] ${cwd}` +
            ` (harness ${msg.harness})` +
            (msg.profile ? ` (profile ${msg.profile})` : '') +
            `: ${msg.prompt.slice(0, 60)}`,
        );
        host.enqueue(prompt);
      } catch (e) {
        sessions.delete(msg.sessionId);
        failSession(msg.sessionId, cwd, e instanceof Error ? e.message : String(e));
      }
      break;
    }
    case 'task.msg': {
      let host: Host | null = null;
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
    case 'task.stop': {
      const host = sessions.get(msg.sessionId);
      if (host) {
        await host.stop();
      } else {
        // Not hosted here. Most often the CLI restarted while the relay still had the
        // session down as running: nothing would answer, and the page would spin forever
        // on a turn that no process is running any more. Saying "interrupted" is the
        // truthful answer — whatever it was doing did not survive, and the person asked
        // for it to stop.
        const stored = sessStore[msg.sessionId];
        up({
          t: 'sess.event',
          sessionId: msg.sessionId,
          cwd: stored?.cwd ?? '',
          event: { kind: 'status', status: 'interrupted', ts: Date.now() },
        });
      }
      break;
    }
    case 'perm.decision':
      // No revival here: approvals only ever live in memory, so a restart clears them
      sessions.get(msg.sessionId)?.decide(msg.requestId, msg.allow);
      break;
    case 'choice.answer':
      sessions.get(msg.sessionId)?.answerChoice(msg.choiceId, msg.answer);
      break;
    case 'choice.ignore':
      sessions.get(msg.sessionId)?.ignoreChoice(msg.choiceId);
      break;
    case 'http.req':
      void tunnel(msg, up);
      break;
    case 'dev.req':
      void handleDeviceQuery(msg, {
        knownSdkSessionIds: () =>
          new Set(
            Object.values(sessStore)
              .map((s) => s.sdkSessionId)
              .filter((id): id is string => Boolean(id)),
          ),
        reply: up,
      });
      break;
    case 'ping':
      up({ t: 'pong' });
      break;
    case 'fleet.lease.res': {
      const wait = leaseWaiters.get(msg.taskId);
      if (wait) {
        leaseWaiters.delete(msg.taskId);
        clearTimeout(wait.timer);
        wait.resolve(msg.ok === true);
      }
      break;
    }
  }
}

function up(msg: CliToRelay): void {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

/** Routine / medic dispatches share the same host path as phone `task.new`. */
function dispatchFleetJob(job: {
  source: string;
  title: string;
  prompt: string;
  agent: string;
  harness: string;
}): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  const sessionId = crypto.randomUUID();
  const cwd = expandHome(config.projects?.[0] ?? homedir());
  try {
    const host = makeHost(sessionId, cwd, undefined, undefined, job.harness);
    sessStore[sessionId] = { cwd, updatedAt: Date.now(), harness: job.harness };
    saveSessStore();
    console.log(`Fleet ${job.source} [${sessionId.slice(0, 8)}] ${cwd} (harness ${job.harness}): ${job.title}`);
    host.enqueue(job.prompt);
    return true;
  } catch (e) {
    sessions.delete(sessionId);
    failSession(sessionId, cwd, e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** Pending DO lease claims keyed by task id (resolved by `fleet.lease.res`). */
const leaseWaiters = new Map<string, { resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> }>();

function claimLease(taskId: string): Promise<boolean> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.resolve(false);
  return new Promise((resolve) => {
    const prev = leaseWaiters.get(taskId);
    if (prev) {
      clearTimeout(prev.timer);
      prev.resolve(false);
    }
    const timer = setTimeout(() => {
      leaseWaiters.delete(taskId);
      resolve(false);
    }, 8_000);
    leaseWaiters.set(taskId, { resolve, timer });
    up(leaseClaimFrame(taskId));
  });
}

const fleetRuntime = startFleetRuntime({
  dispatch: dispatchFleetJob,
  claimLease,
  applySpool: (entry) => {
    if (!entry.choiceId || !entry.sessionId) return true;
    const host = sessions.get(entry.sessionId);
    if (!host) return false;
    host.answerChoice(entry.choiceId, entry.answer);
    return true;
  },
});
if (fleetRuntime.seeded) {
  console.log(`Fleet active (${loadFleetConfig().autonomy?.level ?? 'onboarding'}) at ${fleetRuntime.home}`);
}

connect();
console.log(`agents CLI started as ${DEVICE_NAME} (${DEVICE_ID})`);
