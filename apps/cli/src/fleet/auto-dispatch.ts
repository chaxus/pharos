/**
 * Claim open tasks via DO lease and dispatch them like a phone `task.new`.
 */
import { guestMayClaim, type FleetConfig } from '@alixex/agents-fleet';
import type { CliToRelay } from '@alixex/agents-protocol';
import { FLEET_HOME, goalDispatchPrompt } from './home.ts';
import { claimTaskLease } from './lease-wait.ts';
import type { LeaseResponse } from './claim.ts';
import { listOpenTasks, markTaskRunning } from './open-tasks.ts';

export type AutoDispatchResult = {
  claimed: string[];
  skipped: string[];
};

const MAX_PER_TICK = 3;

export async function claimAndDispatchOpenTasks(opts: {
  cfg: FleetConfig;
  home?: string;
  send: (msg: CliToRelay) => boolean;
  dispatch: (job: {
    source: string;
    title: string;
    prompt: string;
    agent: string;
    harness: string;
  }) => boolean | Promise<boolean>;
  /** Override claim (tests). */
  claim?: (taskId: string) => Promise<LeaseResponse>;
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
    const lease = opts.claim ? await opts.claim(task.id) : await claimTaskLease(task.id, opts.send);
    if (!lease.ok) {
      skipped.push(`${task.id}:${lease.reason ?? 'held'}`);
      continue;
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
