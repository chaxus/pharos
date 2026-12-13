/**
 * The device's own configuration: ~/.config/agents/config.json, plus the environment
 * overrides and the first-run prompt that create it.
 *
 * Note what is *not* in here: anything about permissions, tools or memory. A session
 * dispatched from a phone is an ordinary local session, governed entirely by this machine's
 * own claude configuration — one place to look, whichever way you started the session.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import type { Profile } from './profiles.ts';
import type { AcpHarness } from './acp.ts';
import { EXIT, CONFIG_PATH, CONFIG_DIR, LEGACY_PATHS } from './cli.ts';

export interface Config {
  url: string;
  /** Shared-secret credential. Either this or deviceToken must be present — never neither. */
  key?: string;
  /** Written by `agents login`. Takes priority over key — see connect(). */
  deviceToken?: string;
  name?: string;
  projects?: string[];
  /** Named provider/model presets offered when dispatching; see profiles.ts. */
  profiles?: Record<string, Profile>;
  /**
   * Harnesses other than the built-in Claude host, keyed by the name a task carries.
   *
   * Each entry is a launch command this device runs, so the credentials inside it stay here.
   * DeepSeek Harness is the expected first entry; see the CLI README for a worked one.
   */
  harnesses?: Record<string, AcpHarness>;
  /** Optional shared passphrase for control-plane AES-256-GCM end-to-end encryption. */
  e2eKey?: string;
  // Deliberately no permission settings here. Permissions live in this machine's claude
  // configuration and nowhere else — a second place to configure them is a second place to
  // get them wrong, and the two would disagree the moment either changed.
}

/** Read a JSON file, or null when it is missing or unparseable. */
export function readJsonFile<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Write into ~/.config/agents/, creating the directory on first use. */
export function writeConfigFile(path: string, value: unknown): void {
  mkdirSync(CONFIG_DIR, { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

/** Apply the environment overrides in place. Shared with `agents login`, which needs only the URL. */
export function applyEnvOverrides(cfg: Partial<Config>): Partial<Config> {
  if (process.env.AGENTS_URL) cfg.url = process.env.AGENTS_URL;
  if (process.env.AGENTS_KEY) {
    cfg.key = process.env.AGENTS_KEY;
    if (!process.env.AGENTS_TOKEN) delete cfg.deviceToken;
  }
  if (process.env.AGENTS_TOKEN) cfg.deviceToken = process.env.AGENTS_TOKEN;
  if (process.env.AGENTS_E2E_KEY) cfg.e2eKey = process.env.AGENTS_E2E_KEY;
  return cfg;
}

export async function loadConfig(): Promise<Config> {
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
  applyEnvOverrides(cfg);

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
