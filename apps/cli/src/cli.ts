/**
 * Command-line surface: argument parsing, help, version and `status`.
 *
 * Kept away from index.ts so the agent loop stays about the agent loop, and so
 * these can be unit-tested without opening a socket.
 *
 * Design rule: everything here has to work for a script or another agent, not
 * just for a human at a terminal — a stable exit code, `--json` where there is
 * anything to report, and never a prompt when stdin is not a TTY.
 */
import { homedir } from 'node:os';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Exit codes are part of the interface — scripts branch on them. */
export const EXIT = {
  /** Clean shutdown, or an informational command that printed what was asked. */
  OK: 0,
  /** Something went wrong at runtime (relay unreachable, unexpected failure). */
  ERROR: 1,
  /** Bad usage, or missing/unusable configuration. Retrying will not help. */
  CONFIG: 2,
} as const;

export type Command =
  | 'run'
  | 'login'
  | 'open'
  | 'install'
  | 'uninstall'
  | 'status'
  | 'help'
  | 'version'
  | 'fleet-init'
  | 'doctor'
  | 'tick'
  | 'add'
  | 'decide'
  | 'mcp-fleet'
  | 'history-grant';

export interface Args {
  command: Command;
  /** Print machine-readable JSON instead of prose. */
  json: boolean;
  /** `history-grant --rotate`: mint a new token and invalidate the old one. */
  rotate: boolean;
  /** `open --no-browser`: print QR and URL without launching a browser. */
  noBrowser?: boolean;
  /** Positional args after the command (`add` title, `decide` ref + answer). */
  rest: string[];
}

const COMMANDS = new Set<Command>([
  'run',
  'login',
  'open',
  'install',
  'uninstall',
  'status',
  'help',
  'version',
  'fleet-init',
  'doctor',
  'tick',
  'add',
  'decide',
  'mcp-fleet',
  'history-grant',
]);

/** Commands that consume leftover positional arguments. */
const REST_COMMANDS = new Set<Command>(['add', 'decide']);

/**
 * Parse `process.argv.slice(2)`. Unknown input is not guessed at: the caller
 * gets `null` and should exit with EXIT.CONFIG rather than doing something the
 * user did not ask for.
 */
export function parseArgs(argv: string[]): Args | null {
  let command: Command | null = null;
  let json = false;
  let rotate = false;
  let noBrowser = false;
  const rest: string[] = [];

  for (const arg of argv) {
    if (arg === '--json') json = true;
    else if (arg === '--rotate') rotate = true;
    else if (arg === '--no-browser') noBrowser = true;
    else if (arg === '--help' || arg === '-h') command = command ?? 'help';
    else if (arg === '--version' || arg === '-v') command = command ?? 'version';
    else if (!arg.startsWith('-') && command === null && COMMANDS.has(arg as Command)) {
      command = arg as Command;
    } else if (!arg.startsWith('-') && command && REST_COMMANDS.has(command)) {
      rest.push(arg);
    } else return null;
  }
  return { command: command ?? 'run', json, rotate, ...(noBrowser ? { noBrowser: true } : {}), rest };
}

/** The version this CLI was published as, straight from its package.json. */
export function version(): string {
  try {
    const pkgPath = join(dirname(dirname(fileURLToPath(import.meta.url))), 'package.json');
    return (JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/**
 * Everything this CLI keeps on the machine lives in one directory.
 *
 * `~/.config/agents/` rather than a couple of dotfiles in $HOME: "agents" is a
 * generic enough word that a bare `~/.agents.json` would be asking for a clash
 * with some other tool, and a directory namespace makes that a non-issue.
 */
export const CONFIG_DIR = join(homedir(), '.config', 'agents');
export const CONFIG_PATH = join(CONFIG_DIR, 'config.json');
export const SESSION_STORE_PATH = join(CONFIG_DIR, 'sessions.json');

/**
 * Where the files lived before the rename (the tool used to be called tether).
 * They are read once, migrated to the paths above, and never written again.
 */
export const LEGACY_PATHS = {
  config: join(homedir(), '.tether.json'),
  sessions: join(homedir(), '.tether-sessions.json'),
} as const;

export const LAUNCHD_LABEL = 'com.chaxus.agents';
export const PLIST_PATH = join(homedir(), 'Library/LaunchAgents', `${LAUNCHD_LABEL}.plist`);
/** systemd user unit name (Linux). */
export const UNIT_NAME = 'agents';
export const UNIT_PATH = join(homedir(), '.config/systemd/user', `${UNIT_NAME}.service`);
export const LOG_PATH =
  process.platform === 'linux'
    ? join(homedir(), '.config/agents/agents.log')
    : join(homedir(), 'Library/Logs/agents.log');
/** Path of the service definition the current OS uses. */
export const SERVICE_PATH = process.platform === 'linux' ? UNIT_PATH : PLIST_PATH;

export function helpText(): string {
  return `agents ${version()} — connect this machine to your relay.

Usage:
  agents [run]            Connect to the relay and wait for tasks (default).
  agents login            Link this device to a GitHub account instead of a
                          shared key — only on deployments that offer it.
                          Prints a link, opens it if it can, waits for you to
                          approve on your phone or in a browser.
  agents open             Mint a 60s one-time sign-in link + terminal QR code
    [--no-browser]        so a phone or browser signs in with zero typing.
  agents install          Install a background service that keeps it running
                          (launchd on macOS, systemd --user on Linux): starts at
                          login, restarts on crash.
  agents uninstall        Remove that background service.
  agents status [--json]  Report configuration and service state, then exit.
  agents fleet-init       Seed ~/.config/agents/fleet from templates/fleet
                          (autonomy policy, memory, agent profiles). Idempotent.
  agents doctor [--json]  Check relay config, fleet seed, dispatch.harness.
  agents tick [--json]    Run one fleet tick + medic (offline journal / proposals).
  agents add <title…>     Create an owner task under fleet/tasks/.
  agents decide <ref> <a> Record a local decision (e.g. D-0012 A) under fleet/decisions/.
  agents mcp-fleet        Stdio MCP server for fleet list/read/write (used by sessions).
  agents history-grant [--rotate]
                          Mint a history consent token for Logs / token stats
                          (printed once). --rotate replaces an existing token.
  agents help             Show this text.
  agents version          Print the version.

Configuration (${CONFIG_PATH}):
  url             Relay URL, e.g. https://agents.example.workers.dev
  key             The AGENTS_KEY the relay was deployed with — one of two ways
                  to authenticate; \`agents login\` writes the other
  deviceToken     Written by \`agents login\`. Takes priority over key if both
                  are present: a login supersedes the shared key it followed.
  name            Display name for this machine (default: hostname)
  projects        Directories offered when dispatching a task from the phone
  profiles        Optional named provider presets, offered as a picker on the phone.
                  Dispatch without picking one — the default — and a task runs on
                  whatever this machine already uses, exactly as it did before:
                    "profiles": {
                      "deepseek": {
                        "label": "DeepSeek (cheap, long jobs)",
                        "env": {
                          "ANTHROPIC_BASE_URL": "https://api.deepseek.com/anthropic",
                          "ANTHROPIC_AUTH_TOKEN": "sk-..."
                        },
                        "model": "claude-sonnet-4-5"
                      }
                    }
                  Keys stay on this machine: only the name and label are sent.

                  Use ANTHROPIC_AUTH_TOKEN, not ANTHROPIC_API_KEY: on a machine
                  signed in to a Claude subscription a bare API key is ignored
                  (it needs interactive approval), and the subscription token is
                  sent to the third-party endpoint instead, which answers 401.

                  Cost figures are dropped for profiled sessions — the SDK prices
                  them off Anthropic's table whoever answered, measured ~10x out.
                  Token counts stay accurate.

                  To do the same in a terminal, no wrapper needed:
                    claude --settings ~/.config/claude-deepseek.json

  harnesses       Optional ACP agents (Codex, OpenCode, …), magpie-style. The built-in
                  name "claude" is always offered and uses the Claude Agent SDK here.
                  Merge examples from templates/harnesses.example.json. The phone must
                  pick a harness before every dispatch — there is no silent default.

  Permissions, tools and memory are not configured here. A remote Claude session is an
  ordinary local session: it obeys this machine's own claude settings, and where
  running claude in a terminal would prompt you, agents prompts you on the phone.

Environment:
  AGENTS_URL      Overrides url — set this to configure without prompting
  AGENTS_KEY      Overrides key — same
  AGENTS_TOKEN    Overrides deviceToken — same, and outranks AGENTS_KEY too

  AGENTS_URL and one of AGENTS_KEY/AGENTS_TOKEN must be set when stdin is not
  a terminal (a service, a CI job, another agent): agents refuses to prompt
  where nobody can answer.

Exit codes:
  ${EXIT.OK}  success
  ${EXIT.ERROR}  runtime failure
  ${EXIT.CONFIG}  bad usage or missing configuration

Docs: https://github.com/chaxus/agents`;
}

export interface StatusReport {
  version: string;
  configPath: string;
  /** Whether a relay URL and *some* credential (key or device token) could be resolved. */
  configured: boolean;
  /** Where each value came from, so "why is it using that relay?" is answerable. */
  source: { url: 'env' | 'file' | 'none'; key: 'env' | 'file' | 'none'; token: 'env' | 'file' | 'none' };
  /** Relay URL. Never the key — status output ends up in logs and issue reports. */
  url: string | null;
  deviceName: string | null;
  projects: string[];
  sessionStore: { path: string; sessions: number };
  service: {
    label: string;
    installed: boolean;
    /** Service definition path (plist on macOS, unit file on Linux). */
    plistPath: string;
    logPath: string;
    kind: 'launchd' | 'systemd';
  };
  /** Fleet workbench, when seeded. Never prints secrets. */
  fleet: { seeded: boolean; autonomy: string; home: string };
}

/** Where the snapshot reads from. Overridable so tests never touch a real home. */
export interface StatusSources {
  env: NodeJS.ProcessEnv;
  configPath: string;
  /**
   * Pre-rename config location, read when the current one is absent. Overridable for the
   * same reason as the rest: left hardcoded it reaches into the real home directory, and a
   * developer who still has the old file gets a green "nothing is configured" test.
   */
  legacyConfigPath: string;
  sessionStorePath: string;
  /** Service definition path override (plist or unit). */
  plistPath: string;
}

/**
 * A snapshot of what this machine is configured to do — no network, no side
 * effects, safe to run at any time. The access key is deliberately omitted.
 */
export function statusReport(sources: Partial<StatusSources> = {}): StatusReport {
  const {
    env = process.env,
    configPath = CONFIG_PATH,
    legacyConfigPath = LEGACY_PATHS.config,
    sessionStorePath = SESSION_STORE_PATH,
    plistPath = SERVICE_PATH,
  } = sources;

  // Read the current location, falling back to the pre-rename one so `status`
  // tells the truth on a machine that has not been restarted since the rename.
  let file: Record<string, unknown> = {};
  for (const p of [configPath, legacyConfigPath]) {
    try {
      file = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
      break;
    } catch {
      /* try the next location */
    }
  }
  const url = env.AGENTS_URL || (typeof file.url === 'string' ? file.url : '') || null;
  const key = env.AGENTS_KEY || (typeof file.key === 'string' ? file.key : '') || null;
  const token = env.AGENTS_TOKEN || (typeof file.deviceToken === 'string' ? file.deviceToken : '') || null;

  let sessions = 0;
  try {
    sessions = Object.keys(JSON.parse(readFileSync(sessionStorePath, 'utf8')) as object).length;
  } catch {
    /* no session map yet */
  }

  // Fleet status is best-effort: status must never throw because the workbench is missing.
  let fleetSeeded = false;
  let fleetAutonomy = 'onboarding';
  const fleetHome = join(dirname(configPath), 'fleet');
  try {
    fleetSeeded = existsSync(join(fleetHome, 'policies', 'autonomy.md')) || existsSync(join(fleetHome, 'config.json'));
    if (existsSync(join(fleetHome, 'config.json'))) {
      const fc = JSON.parse(readFileSync(join(fleetHome, 'config.json'), 'utf8')) as {
        autonomy?: { level?: string };
      };
      fleetAutonomy = fc.autonomy?.level ?? 'onboarding';
    }
  } catch {
    /* leave defaults */
  }

  return {
    version: version(),
    configPath,
    // Either credential is enough — a device that logged in has no key, and that's fine.
    configured: !!url && (!!key || !!token),
    source: {
      url: env.AGENTS_URL ? 'env' : typeof file.url === 'string' && file.url ? 'file' : 'none',
      key: env.AGENTS_KEY ? 'env' : typeof file.key === 'string' && file.key ? 'file' : 'none',
      token: env.AGENTS_TOKEN ? 'env' : typeof file.deviceToken === 'string' && file.deviceToken ? 'file' : 'none',
    },
    url,
    deviceName: typeof file.name === 'string' ? file.name : null,
    projects: Array.isArray(file.projects) ? (file.projects as string[]) : [],
    sessionStore: { path: sessionStorePath, sessions },
    service: {
      label: process.platform === 'linux' ? UNIT_NAME : LAUNCHD_LABEL,
      installed: existsSync(plistPath),
      plistPath,
      logPath: LOG_PATH,
      kind: process.platform === 'linux' ? 'systemd' : 'launchd',
    },
    fleet: { seeded: fleetSeeded, autonomy: fleetAutonomy, home: fleetHome },
  };
}

/** Human-readable rendering of the same snapshot `--json` returns. */
export function formatStatus(r: StatusReport): string {
  // Token outranks key when both are present (same priority `agents run` uses to connect),
  // so this reports whichever one would actually be used, not just whether either exists.
  const credential =
    r.source.token !== 'none'
      ? `device token (from ${r.source.token})`
      : r.source.key !== 'none'
        ? `access key (from ${r.source.key})`
        : 'missing';
  return [
    `agents ${r.version}`,
    `config      ${r.configPath}${r.configured ? '' : ' (not configured yet)'}`,
    `relay       ${r.url ?? '—'}${r.url ? ` (from ${r.source.url})` : ''}`,
    `credential  ${credential}`,
    `device      ${r.deviceName ?? '(hostname)'}`,
    `projects    ${r.projects.length ? r.projects.join(', ') : '—'}`,
    `sessions    ${r.sessionStore.sessions} remembered`,
    `fleet       ${r.fleet.seeded ? `${r.fleet.autonomy} (${r.fleet.home})` : 'not seeded — agents fleet-init'}`,
    `service     ${r.service.installed ? `installed (${r.service.kind}: ${r.service.label})` : 'not installed'}`,
    r.service.installed ? `log         ${r.service.logPath}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
