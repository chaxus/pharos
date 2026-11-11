/**
 * On-disk fleet workbench under `~/.config/agents/fleet/`.
 * Seeded from `templates/fleet` by `agents fleet-init`. Runtime knobs live in
 * `config.json` (JSON — no TOML dependency); human templates stay Markdown/TOML.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AutonomyLevel, FleetConfig } from '@alixex/agents-fleet';
import { CONFIG_DIR } from '../cli.ts';

/** Overridable for the `agents mcp-fleet` child (AGENTS_FLEET_HOME). */
export const FLEET_HOME = process.env.AGENTS_FLEET_HOME?.trim() || join(CONFIG_DIR, 'fleet');
export const FLEET_CONFIG_PATH = join(FLEET_HOME, 'config.json');

const FLEET_DIRS = ['memory', 'tasks', 'decisions', 'journal', 'reports', 'agents', 'policies'] as const;

/** Default runtime config when the owner has not graduated yet. */
export function defaultFleetConfig(): FleetConfig {
  return {
    autonomy: { level: 'onboarding', batchMinutes: 15, renotifyHours: 3 },
    judge: { enabled: true },
    gates: { githubRest: true, extra: [] },
    // No harness here on purpose: routines stay journal-only until the owner picks one.
    dispatch: {},
    host: { role: 'primary', caps: [] },
    brain: { mcp: true },
  };
}

export function fleetSeeded(home = FLEET_HOME): boolean {
  return existsSync(join(home, 'policies', 'autonomy.md')) || existsSync(join(home, 'config.json'));
}

export function loadFleetConfig(path = FLEET_CONFIG_PATH): FleetConfig {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as FleetConfig;
    const base = defaultFleetConfig();
    return {
      ...base,
      ...raw,
      autonomy: { ...base.autonomy, ...raw.autonomy },
      host: { ...base.host, ...raw.host },
      brain: { ...base.brain, ...raw.brain },
      judge: { ...base.judge, ...raw.judge },
      dispatch: { ...base.dispatch, ...raw.dispatch },
      gates: { ...base.gates, ...raw.gates },
    };
  } catch {
    return defaultFleetConfig();
  }
}

export function saveFleetConfig(cfg: FleetConfig, path = FLEET_CONFIG_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(cfg, null, 2) + '\n');
}

/** Repo `templates/fleet` next to this checkout, or beside the installed package. */
export function templatesFleetRoot(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    join(here, '..', '..', '..', '..', 'templates', 'fleet'),
    join(here, '..', '..', '..', 'templates', 'fleet'),
    join(here, '..', 'templates', 'fleet'),
  ];
  for (const c of candidates) {
    if (existsSync(join(c, 'policies', 'autonomy.md'))) return c;
  }
  return null;
}

export type FleetInitResult = { ok: true; home: string; created: boolean } | { ok: false; reason: string };

/**
 * Copy seed Markdown/TOML into the fleet home and write a JSON runtime config
 * if missing. Idempotent: existing files are left alone.
 */
export function fleetInit(home = FLEET_HOME): FleetInitResult {
  const templates = templatesFleetRoot();
  if (!templates) {
    return { ok: false, reason: 'templates/fleet not found next to this install' };
  }
  const existed = fleetSeeded(home);
  mkdirSync(home, { recursive: true });
  for (const d of FLEET_DIRS) mkdirSync(join(home, d), { recursive: true });

  // Seed top-level policy / config.toml / memory / agents profiles.
  for (const name of ['config.toml', 'README.md', 'policies', 'memory', 'agents']) {
    const src = join(templates, name);
    const dest = join(home, name);
    if (!existsSync(src)) continue;
    if (existsSync(dest)) continue;
    cpSync(src, dest, { recursive: true });
  }

  if (!existsSync(FLEET_CONFIG_PATH) && home === FLEET_HOME) {
    saveFleetConfig(defaultFleetConfig(), FLEET_CONFIG_PATH);
  } else if (!existsSync(join(home, 'config.json'))) {
    saveFleetConfig(defaultFleetConfig(), join(home, 'config.json'));
  }

  return { ok: true, home, created: !existed };
}

export function autonomyLevel(cfg: FleetConfig = loadFleetConfig()): AutonomyLevel {
  return cfg.autonomy?.level ?? 'onboarding';
}

/**
 * Wrap a one-sentence owner goal the way noop's dispatcher would: break down,
 * parallelise, only escalate with a choice card. Used when the console marks
 * the dispatch as a goal (or when the fleet home is seeded and the prompt is
 * short enough to be a goal).
 */
export function goalDispatchPrompt(goal: string, fleetHome = FLEET_HOME): string {
  const trimmed = goal.trim();
  return [
    'You are the fleet dispatcher on this machine.',
    `Fleet data directory: ${fleetHome}`,
    'Owner goal (one sentence):',
    trimmed,
    '',
    'Break the goal into the smallest parallel tasks you can start now.',
    'Do preparation that does not need a decision first.',
    'For irreversible steps (merge, release, force-push, publish, secrets, production), stop and ask with a short options card + recommendation — never bypass local permissions.',
    'When autonomy policy says you may decide yourself, do so; otherwise ask.',
    'Return a crisp plan and start the first actionable step in this session.',
  ].join('\n');
}
