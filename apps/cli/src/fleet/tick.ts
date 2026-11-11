/**
 * Primary-host fleet tick: due routines → dispatch callbacks.
 * Medic is a stub that only journals; shadow judge lands with proposal batches.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { needsApproval, type FleetConfig } from '@alixex/agents-fleet';
import { FLEET_HOME, goalDispatchPrompt } from './home.ts';

export type RoutineSpec = {
  name: string;
  /** Interval in minutes for MVP; wall-clock cron lands later. */
  everyMinutes: number;
  agent: string;
  prompt: string;
  readonly?: boolean;
};

export type FleetTickDeps = {
  home?: string;
  cfg: FleetConfig;
  /** Default routines when none were persisted. */
  routines?: RoutineSpec[];
  nowMs?: () => number;
  /**
   * Start a session for a due routine. Caller owns session ids / relay.
   * Return false to skip recording a run (e.g. device offline).
   */
  dispatch: (job: {
    source: string;
    title: string;
    prompt: string;
    agent: string;
    /** Required — same as phone dispatch: never invent a default harness. */
    harness: string;
  }) => boolean | Promise<boolean>;
};

type TickState = {
  lastRun: Record<string, number>;
};

const DEFAULT_ROUTINES: RoutineSpec[] = [
  {
    name: 'triage-inbound',
    everyMinutes: 60,
    agent: 'dispatcher',
    prompt:
      'Scan inbound signals since the last journal entry: GitHub notifications, PRs requesting review, issues assigned to the owner, CI failures on open PRs. Dedupe against tasks/ and journal/, then emit follow-ups routed to the right agent.',
  },
  {
    name: 'daily-report',
    everyMinutes: 24 * 60,
    agent: 'reporter',
    prompt: "Write today's daily report to reports/daily/ from the journal and GitHub activity. Send a short summary.",
  },
];

function statePath(home: string): string {
  return join(home, 'journal', 'tick-state.json');
}

function loadState(home: string): TickState {
  try {
    return JSON.parse(readFileSync(statePath(home), 'utf8')) as TickState;
  } catch {
    return { lastRun: {} };
  }
}

function saveState(home: string, state: TickState): void {
  mkdirSync(join(home, 'journal'), { recursive: true });
  writeFileSync(statePath(home), JSON.stringify(state, null, 2) + '\n');
}

function appendJournal(home: string, line: string): void {
  mkdirSync(join(home, 'journal'), { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  appendFileSync(join(home, 'journal', `${day}.md`), `- ${new Date().toISOString()} ${line}\n`);
}

/** One medic pass: note whether the fleet home looks healthy. */
export function medicOnce(home = FLEET_HOME): { ok: boolean; detail: string } {
  const need = ['policies/autonomy.md', 'config.json'];
  const missing = need.filter((p) => !existsSync(join(home, p)));
  if (missing.length) {
    const detail = `medic: missing ${missing.join(', ')} — run \`agents fleet-init\``;
    appendJournal(home, detail);
    return { ok: false, detail };
  }
  return { ok: true, detail: 'medic: ok' };
}

/**
 * Run due routines once. Safe to call on an interval from `agents run`.
 * Self-generated work still respects `needsApproval` — onboarding will skip
 * dispatch and only journal the proposal.
 */
export async function fleetTick(deps: FleetTickDeps): Promise<{ ran: string[]; skipped: string[] }> {
  const home = deps.home ?? FLEET_HOME;
  const now = (deps.nowMs ?? Date.now)();
  const routines = deps.routines ?? DEFAULT_ROUTINES;
  const state = loadState(home);
  const ran: string[] = [];
  const skipped: string[] = [];

  for (const r of routines) {
    const last = state.lastRun[r.name] ?? 0;
    if (now - last < r.everyMinutes * 60_000) continue;
    const source = `routine:${r.name}`;
    if (needsApproval(deps.cfg, source)) {
      appendJournal(home, `proposed ${source} (waiting owner — autonomy ${deps.cfg.autonomy?.level ?? 'onboarding'})`);
      state.lastRun[r.name] = now;
      skipped.push(r.name);
      continue;
    }
    const harness = deps.cfg.dispatch?.harness?.trim();
    if (!harness) {
      appendJournal(home, `deferred ${source}: set dispatch.harness in fleet/config.json (no silent default agent)`);
      state.lastRun[r.name] = now;
      skipped.push(r.name);
      continue;
    }
    const title = `routine:${r.name}`;
    const prompt = goalDispatchPrompt(`[routine:${r.name} / ${r.agent}] ${r.prompt}`, home);
    const ok = await deps.dispatch({ source, title, prompt, agent: r.agent, harness });
    state.lastRun[r.name] = now;
    if (ok) {
      ran.push(r.name);
      appendJournal(home, `ran ${source}`);
    } else {
      skipped.push(r.name);
      appendJournal(home, `dispatch deferred ${source}`);
    }
  }

  saveState(home, state);
  return { ran, skipped };
}

export { DEFAULT_ROUTINES };
