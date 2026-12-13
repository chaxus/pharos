/**
 * Pharos device CLI: outbound WSS to the relay, local SessionHost / Cursor / ACP dispatch,
 * permission forwarding, and localhost preview tunnel.
 */
import { hostname, homedir } from 'node:os';
import { WebSocket } from 'ws';
import {
  CONTROL_VERSION,
  openPrompt,
  parseMessage,
  sealSessionEvent,
  type CliToRelay,
  type RelayToCli,
  type SessionEvent,
} from '@alixex/agents-protocol';
import { HarnessRegistry, expandHome, type Host } from './harness-registry.ts';
import { createSessionWorktree } from './worktree.ts';
import { profileSummaries } from './profiles.ts';
import { loadConfig, readJsonFile, writeConfigFile } from './config.ts';
import { installDaemon, uninstallDaemon } from './daemon.ts';
import { loginCommand } from './login.ts';
import { tunnel } from './tunnel.ts';
import { startHeartbeat } from './heartbeat.ts';
import { fleetInit, goalDispatchPrompt, loadFleetConfig } from './fleet/home.ts';
import { startFleetRuntime } from './fleet/boot.ts';
import { runFleetCommand } from './fleet/commands.ts';
import { mirrorChoiceEvent } from './fleet/mirror-choice.ts';
import { claimTaskLease, resolveLeaseResponse } from './fleet/lease-wait.ts';
import { runFleetMcpStdio } from './fleet/mcp-stdio.ts';
import { handleDeviceQuery } from './device-query.ts';
import { startScheduler } from './scheduler.ts';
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
  case 'mcp-fleet':
    await runFleetMcpStdio();
    process.exit(EXIT.OK);
  case 'history-grant':
    process.exit((await import('./history-grant.ts')).runHistoryGrant({ rotate: args.rotate }));
  case 'install':
    installDaemon();
    process.exit(EXIT.OK);
  case 'uninstall':
    uninstallDaemon();
    process.exit(EXIT.OK);
  case 'login':
    await loginCommand();
    process.exit(EXIT.ERROR); // unreachable in practice; here so a future bug fails loud, not by falling into loadConfig()
  case 'open':
    await (await import('./open.ts')).openCommand({ noBrowser: args.noBrowser, json: args.json });
    process.exit(EXIT.OK);
  case 'run':
    break; // fall through to the agent loop below
}

const config = await loadConfig();
const DEVICE_ID = hostname();
const DEVICE_NAME = config.name || DEVICE_ID.replace(/\.local$/, '');
const registry = new HarnessRegistry();
const sessions = new Map<string, Host>();
const worktreeRoots = new Set<string>();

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

/** Build a session host via HarnessRegistry — used both for new sessions and for reviving old ones. */
const E2E_SENSITIVE_KINDS = new Set([
  'user',
  'text',
  'thinking',
  'plan',
  'tool',
  'toolResult',
  'permission',
  'choice',
  'result',
]);

function emitSessionEvent(sessionId: string, cwd: string, event: SessionEvent): void {
  const secret = config.e2eKey?.trim();
  if (!secret || !E2E_SENSITIVE_KINDS.has(event.kind)) {
    up({ t: 'sess.event', sessionId, cwd, event });
    return;
  }
  void sealSessionEvent(secret, event).then(
    (sealed) => up({ t: 'sess.event', sessionId, cwd, event: sealed }),
    () => up({ t: 'sess.event', sessionId, cwd, event }),
  );
}

function makeHost(
  sessionId: string,
  cwdInput: string,
  initialSdkSessionId?: string,
  profile?: string,
  harnessName?: string,
  revived = false,
  model?: string,
): Host {
  const cwd = expandHome(cwdInput);
  const host = registry.createHost({
    sessionId,
    cwdInput,
    config,
    initialSdkSessionId,
    profile,
    harnessName,
    revived,
    model,
    emit: (event) => emitSessionEvent(sessionId, cwd, event),
    onClaudeEvent: (event) => mirrorChoiceEvent(sessionId, event),
    onPersistSession: (sdkSessionId, resolvedCwd, resolvedHarness) => {
      sessStore[sessionId] = {
        cwd: resolvedCwd,
        sdkSessionId,
        updatedAt: Date.now(),
        profile,
        harness: resolvedHarness,
      };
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
      projects: config.projects?.length ? config.projects : [process.cwd()],
      profiles: profileSummaries(config.profiles),
      harnesses: registry.summaries(config.harnesses),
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
      const baseCwd = expandHome(msg.cwd);
      let cwd = baseCwd;
      let worktreeNote: string | null = null;
      try {
        if (!msg.harness?.trim()) {
          throw new Error('No agent selected. Pick a harness on the phone (Claude Code, Codex, …) before dispatching.');
        }
        if (msg.worktree) {
          const wt = createSessionWorktree(baseCwd, msg.sessionId);
          if (wt.ok) {
            cwd = wt.path;
            worktreeRoots.add(wt.path);
            worktreeNote = `Isolated git worktree: branch ${wt.branch} (${wt.path})`;
          } else {
            worktreeNote = `Worktree unavailable (${wt.reason}); running in ${baseCwd}`;
          }
        }
        // Resolve before recording anything: a bad profile / harness must not leave a
        // half-created session behind that the phone can keep messaging.
        const host = makeHost(msg.sessionId, cwd, undefined, msg.profile, msg.harness, false, msg.model);
        sessStore[msg.sessionId] = {
          cwd,
          updatedAt: Date.now(),
          profile: msg.profile,
          harness: msg.harness,
        };
        saveSessStore();
        if (worktreeNote) {
          up({
            t: 'sess.event',
            sessionId: msg.sessionId,
            cwd,
            event: { kind: 'status', status: 'running', detail: worktreeNote, ts: Date.now() },
          });
        }
        const rawPrompt = await openPrompt(config.e2eKey?.trim() ?? '', msg.prompt);
        const prompt = msg.goal ? goalDispatchPrompt(rawPrompt) : rawPrompt;
        console.log(
          `New ${msg.goal ? 'goal' : 'task'} [${msg.sessionId.slice(0, 8)}] ${cwd}` +
            ` (harness ${msg.harness})` +
            (msg.profile ? ` (profile ${msg.profile})` : '') +
            `: ${config.e2eKey ? '[e2e encrypted]' : rawPrompt.slice(0, 60)}`,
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
      if (host) {
        try {
          const prompt = await openPrompt(config.e2eKey?.trim() ?? '', msg.prompt);
          host.enqueue(prompt);
        } catch (e) {
          failSession(msg.sessionId, '', e instanceof Error ? e.message : String(e));
        }
      } else failSession(msg.sessionId, '', 'This session is no longer known on the device; start a new task');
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
        allowedRoots: () => [
          ...(config.projects?.length ? config.projects : [process.cwd()]).map((p) => expandHome(p)),
          ...worktreeRoots,
        ],
        runScheduleNow: (id) => scheduler.runNow(id),
        reply: up,
      });
      break;
    case 'fleet.lease.res':
      resolveLeaseResponse(msg);
      break;
    case 'ping':
      up({ t: 'pong' });
      break;
  }
}

function up(msg: CliToRelay): boolean {
  if (ws?.readyState !== WebSocket.OPEN) return false;
  ws.send(JSON.stringify(msg));
  return true;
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

const fleetRuntime = startFleetRuntime({
  dispatch: dispatchFleetJob,
  claimLease: async (taskId) => (await claimTaskLease(taskId, up)).ok === true,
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
const scheduler = startScheduler({
  dispatch: (task) => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return null;
    const sessionId = crypto.randomUUID();
    void handle({
      t: 'task.new',
      sessionId,
      cwd: task.cwd,
      prompt: `[Scheduled: ${task.name}]\n${task.prompt}`,
      harness: task.harness,
      profile: task.profile,
      worktree: task.worktree,
    });
    return sessionId;
  },
});
connect();
console.log(`agents CLI started as ${DEVICE_NAME} (${DEVICE_ID})`);
