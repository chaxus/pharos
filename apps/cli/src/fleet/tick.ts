/**
 * Primary-host fleet tick: due routines → dispatch / propose → batch cards → shadow.
 * Medic lives in medic.ts; proposal I/O in proposals.ts.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { needsApproval, type FleetConfig } from '@alixex/agents-fleet';
import { FLEET_HOME, goalDispatchPrompt } from './home.ts';
import { medicOnce } from './medic.ts';
import { runJudgePass } from './judge.ts';
import { maybeProposeGraduation } from './graduate.ts';
import { listOpenTasks, setTaskStatus } from './open-tasks.ts';
import { drainDecisionSpool, proposeTask, syncProposalBatches, type SpoolEntry } from './proposals.ts';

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
  /** Apply a spooled `agents decide` that targets a live session choice. */
  applySpool?: (entry: SpoolEntry) => boolean;
  /**
   * Claim a Durable Object lease before starting an open task.
   * Return false when another device holds it; omit to skip leasing (single-device).
   */
  claimLease?: (taskId: string) => boolean | Promise<boolean>;
  /** Max open tasks to start per tick (keeps CF Free and local load in check). */
  openTaskLimit?: number;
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

export { medicOnce };

/**
 * Run due routines once. Safe to call on an interval from `agents run`.
 * Self-generated work still respects `needsApproval` — onboarding writes a
 * proposed task (+ eventually a P-xxxx batch) instead of dispatching.
 */
export async function fleetTick(deps: FleetTickDeps): Promise<{
  ran: string[];
  skipped: string[];
  proposed: string[];
  opened: string[];
  batch?: string;
  shadow: string[];
  judgeSource: 'command' | 'heuristic' | 'mixed';
  graduation?: string;
  spool: { applied: number; left: number };
}> {
  const home = deps.home ?? FLEET_HOME;
  const now = (deps.nowMs ?? Date.now)();
  const routines = deps.routines ?? DEFAULT_ROUTINES;
  const state = loadState(home);
  const ran: string[] = [];
  const skipped: string[] = [];
  const proposed: string[] = [];
  const opened: string[] = [];

  for (const r of routines) {
    const last = state.lastRun[r.name] ?? 0;
    if (now - last < r.everyMinutes * 60_000) continue;
    const source = `routine:${r.name}`;
    if (needsApproval(deps.cfg, source)) {
      const created = proposeTask(
        {
          title: `routine:${r.name}`,
          agent: r.agent,
          source,
          body: r.prompt,
        },
        home,
      );
      proposed.push(created.id);
      appendJournal(
        home,
        `proposed ${source} as ${created.id} (waiting owner — autonomy ${deps.cfg.autonomy?.level ?? 'onboarding'})`,
      );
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

  // Owner-approved / owner-created open tasks → claim lease → start a session.
  const harness = deps.cfg.dispatch?.harness?.trim();
  const limit = deps.openTaskLimit ?? 2;
  if (harness && limit > 0) {
    for (const task of listOpenTasks(home).slice(0, limit)) {
      if (deps.claimLease) {
        const got = await deps.claimLease(task.id);
        if (!got) {
          appendJournal(home, `lease missed ${task.id} (held elsewhere)`);
          continue;
        }
      }
      const prompt = goalDispatchPrompt(`[${task.id} / ${task.agent}] ${task.body || task.title}`, home);
      const ok = await deps.dispatch({
        source: `task:${task.id}`,
        title: task.title,
        prompt,
        agent: task.agent,
        harness,
      });
      if (ok) {
        setTaskStatus(task.id, 'active', home);
        opened.push(task.id);
        appendJournal(home, `dispatched open ${task.id}`);
      } else {
        appendJournal(home, `dispatch deferred open ${task.id}`);
      }
    }
  } else if (!harness && listOpenTasks(home).length) {
    appendJournal(home, `open tasks waiting: set dispatch.harness in fleet/config.json`);
  }

  const batchResult = syncProposalBatches(deps.cfg, home, now);
  const judge =
    deps.cfg.judge?.enabled === false
      ? { judged: [] as string[], source: 'heuristic' as const }
      : await runJudgePass(deps.cfg, home);
  const graduated = maybeProposeGraduation(deps.cfg, home);
  if (graduated) appendJournal(home, `proposed graduation ${graduated}`);
  const spool = drainDecisionSpool(deps.applySpool ?? (() => false), home);

  if (batchResult.id && batchResult.action !== 'keep' && batchResult.action !== 'none') {
    appendJournal(home, `batch ${batchResult.action} ${batchResult.id}`);
  }

  return {
    ran,
    skipped,
    proposed,
    opened,
    ...(batchResult.id ? { batch: batchResult.id } : {}),
    shadow: judge.judged,
    judgeSource: judge.source,
    ...(graduated ? { graduation: graduated } : {}),
    spool,
  };
}

export { DEFAULT_ROUTINES };
