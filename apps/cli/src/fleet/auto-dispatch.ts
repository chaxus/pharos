/**
 * Claim open tasks via DO lease and dispatch them like a phone `task.new`.
 * Guest hosts only take low-trust (or cap-matched) work.
 */
import { guestMayClaim, type FleetConfig } from '@alixex/agents-fleet';
import { FLEET_HOME, goalDispatchPrompt } from './home.ts';
import { listOpenTasks, markTaskRunning } from './open-tasks.ts';

export type AutoDispatchResult = {
  claimed: string[];
  skipped: string[];
};

const MAX_PER_TICK = 3;

export async function claimAndDispatchOpenTasks(opts: {
  cfg: FleetConfig;
  home?: string;
  /**
   * Claim a Durable Object lease. Return false when held elsewhere.
   * Omit (or always true) for single-device / offline ticks.
   */
  claimLease?: (taskId: string) => boolean | Promise<boolean>;
  dispatch: (job: {
    source: string;
    title: string;
    prompt: string;
    agent: string;
    harness: string;
  }) => boolean | Promise<boolean>;
  maxPerTick?: number;
}): Promise<AutoDispatchResult> {
  const home = opts.home ?? FLEET_HOME;
  const harness = opts.cfg.dispatch?.harness?.trim();
  const claimed: string[] = [];
  const skipped: string[] = [];
  if (!harness) return { claimed, skipped: ['(no dispatch.harness)'] };

  const open = listOpenTasks(home).slice(0, opts.maxPerTick ?? MAX_PER_TICK);
  for (const task of open) {
    if (!guestMayClaim(task, opts.cfg)) {
      skipped.push(`${task.id}:guest`);
      continue;
    }
    if (opts.claimLease) {
      const got = await opts.claimLease(task.id);
      if (!got) {
        skipped.push(`${task.id}:held`);
        continue;
      }
    }
    const prompt = goalDispatchPrompt(`[task:${task.id} / ${task.agent}] ${task.title}\n\n${task.body}`, home);
    const ok = await opts.dispatch({
      source: `task:${task.id}`,
      title: task.title,
      prompt,
      agent: task.agent,
      harness,
    });
    if (ok) {
      markTaskRunning(task.id, home);
      claimed.push(task.id);
    } else {
      skipped.push(`${task.id}:dispatch`);
    }
  }
  return { claimed, skipped };
}
