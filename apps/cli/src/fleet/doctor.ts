/**
 * `agents doctor` — is this machine ready to host sessions / fleet work?
 * Pure enough to unit-test with injected paths; never prints secrets.
 */
import { existsSync, readFileSync } from 'node:fs';
import { CONFIG_PATH, CONFIG_DIR } from '../cli.ts';
import { FLEET_CONFIG_PATH, FLEET_HOME, fleetSeeded, loadFleetConfig } from './home.ts';

export type DoctorCheck = { id: string; ok: boolean; detail: string };

export type DoctorReport = {
  ok: boolean;
  checks: DoctorCheck[];
};

export type DoctorPaths = {
  configPath?: string;
  fleetHome?: string;
  fleetConfigPath?: string;
  env?: NodeJS.ProcessEnv;
};

type AgentsConfigShape = {
  url?: string;
  key?: string;
  deviceToken?: string;
  harnesses?: Record<string, unknown>;
  projects?: string[];
};

function readConfig(path: string): AgentsConfigShape | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as AgentsConfigShape;
  } catch {
    return null;
  }
}

/** Build the checklist. `ok` is true when the machine can at least connect and run. */
export function doctorReport(paths: DoctorPaths = {}): DoctorReport {
  const configPath = paths.configPath ?? CONFIG_PATH;
  const fleetHome = paths.fleetHome ?? FLEET_HOME;
  const fleetConfigPath = paths.fleetConfigPath ?? FLEET_CONFIG_PATH;
  const env = paths.env ?? process.env;
  const checks: DoctorCheck[] = [];

  const file = existsSync(configPath) ? readConfig(configPath) : null;
  const url = (env.AGENTS_URL?.trim() || file?.url?.trim() || '').replace(/\/$/, '');
  const key = env.AGENTS_KEY?.trim() || file?.key?.trim() || '';
  const token = file?.deviceToken?.trim() || '';
  const authOk = Boolean(url && (key || token));
  checks.push({
    id: 'relay',
    ok: authOk,
    detail: authOk
      ? `relay ${url} (${key ? 'key' : 'deviceToken'})`
      : `missing url/key — set ${configPath} or AGENTS_URL + AGENTS_KEY`,
  });

  const seeded = fleetSeeded(fleetHome);
  checks.push({
    id: 'fleet',
    ok: seeded,
    detail: seeded ? `seeded at ${fleetHome}` : `not seeded — run \`agents fleet-init\` (${CONFIG_DIR}/fleet)`,
  });

  if (seeded) {
    const cfg = loadFleetConfig(fleetConfigPath);
    const harness = cfg.dispatch?.harness?.trim();
    checks.push({
      id: 'dispatch.harness',
      ok: Boolean(harness),
      detail: harness
        ? `dispatch.harness=${harness}`
        : 'set dispatch.harness in fleet/config.json before routines can start sessions',
    });
    checks.push({
      id: 'autonomy',
      ok: true,
      detail: `autonomy ${cfg.autonomy?.level ?? 'onboarding'}`,
    });
  }

  const harnessCount = file?.harnesses ? Object.keys(file.harnesses).length : 0;
  checks.push({
    id: 'harnesses',
    ok: true,
    detail:
      harnessCount > 0
        ? `${harnessCount} ACP harness(es) in config`
        : 'no ACP harnesses in config (built-in claude host still works if configured on the phone)',
  });

  const projects = file?.projects?.length ?? 0;
  checks.push({
    id: 'projects',
    ok: projects > 0 || !authOk,
    detail: projects > 0 ? `${projects} project dir(s)` : 'no projects[] — phone dispatch will ask for a path',
  });

  // Ready to `agents run` if relay auth works; fleet gaps are warnings for tick/routines.
  const ok = authOk;
  return { ok, checks };
}

export function formatDoctor(report: DoctorReport): string {
  const lines = report.checks.map((c) => `${c.ok ? 'ok  ' : 'FAIL'}  ${c.id} — ${c.detail}`);
  lines.push(report.ok ? 'doctor: ready to run' : 'doctor: not ready (see FAIL)');
  return lines.join('\n');
}
