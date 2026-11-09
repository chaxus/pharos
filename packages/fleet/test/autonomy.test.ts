import { describe, expect, it } from 'vitest';
import {
  buildProposalBatch,
  judgeAccuracy,
  judgeMayDecide,
  level,
  needsApproval,
  resolveProposalAnswer,
  shouldRebuildBatch,
} from '../src/autonomy.ts';
import type { FleetConfig, ProposedTask } from '../src/types.ts';

const onboarding: FleetConfig = { autonomy: { level: 'onboarding' } };
const assisted: FleetConfig = { autonomy: { level: 'assisted' } };
const autonomous: FleetConfig = { autonomy: { level: 'autonomous' } };

describe('level', () => {
  it('defaults to onboarding', () => {
    expect(level({})).toBe('onboarding');
  });

  it('honours a per-agent override', () => {
    const cfg: FleetConfig = {
      autonomy: { level: 'onboarding', agents: { reviewer: 'assisted' } },
    };
    expect(level(cfg, 'reviewer')).toBe('assisted');
    expect(level(cfg, 'lead')).toBe('onboarding');
  });
});

describe('needsApproval', () => {
  it('never gates owner or already-approved work', () => {
    expect(needsApproval(onboarding, 'owner')).toBe(false);
    expect(needsApproval(onboarding, 'approved:routine:x')).toBe(false);
    expect(needsApproval(onboarding, 'decision:D-0001')).toBe(false);
  });

  it('gates self-generated work during onboarding', () => {
    expect(needsApproval(onboarding, 'followup:T-1')).toBe(true);
    expect(needsApproval(onboarding, 'routine:pr-review')).toBe(true);
  });

  it('lets housekeeping routines through during onboarding', () => {
    expect(needsApproval(onboarding, 'routine:evolve')).toBe(false);
    expect(needsApproval(onboarding, 'idle')).toBe(false);
  });

  it('lets auto_routines through', () => {
    const cfg: FleetConfig = {
      autonomy: { level: 'onboarding', autoRoutines: ['uptime-watch'] },
    };
    expect(needsApproval(cfg, 'routine:uptime-watch')).toBe(false);
  });

  it('under assisted, only follow-ups optionally need approval', () => {
    expect(needsApproval(assisted, 'routine:pr-review')).toBe(false);
    expect(needsApproval(assisted, 'followup:T-1')).toBe(false);
    const tight: FleetConfig = {
      autonomy: { level: 'assisted', assistedApproveFollowups: true },
    };
    expect(needsApproval(tight, 'followup:T-1')).toBe(true);
  });

  it('under autonomous, never asks', () => {
    expect(needsApproval(autonomous, 'followup:T-1')).toBe(false);
    expect(needsApproval(autonomous, 'routine:anything')).toBe(false);
  });
});

describe('judgeMayDecide', () => {
  it('is false during onboarding', () => {
    expect(judgeMayDecide(onboarding)).toBe(false);
  });

  it('is true once assisted or autonomous', () => {
    expect(judgeMayDecide(assisted)).toBe(true);
    expect(judgeMayDecide(autonomous)).toBe(true);
  });
});

describe('proposal batching', () => {
  const tasks: ProposedTask[] = [
    {
      id: 'T-1',
      title: 'Fix lint',
      agent: 'lead',
      source: 'routine:triage',
      created: '2026-11-09T10:00:00.000Z',
    },
    {
      id: 'T-2',
      title: 'Review PR',
      agent: 'reviewer',
      source: 'routine:pr-review',
      created: '2026-11-09T10:01:00.000Z',
    },
  ];

  it('waits inside the batch window when fewer than 5', () => {
    const now = Date.parse('2026-11-09T10:05:00.000Z');
    expect(buildProposalBatch(onboarding, 'P-0001', tasks, now)).toBeNull();
  });

  it('builds a batch once the window passes', () => {
    const now = Date.parse('2026-11-09T10:20:00.000Z');
    const batch = buildProposalBatch(onboarding, 'P-0001', tasks, now);
    expect(batch?.itemIds).toEqual(['T-1', 'T-2']);
    expect(batch?.options).toContain('all');
    expect(batch?.notifyText).toContain('P-0001');
  });

  it('resolves all / none / picks', () => {
    expect(resolveProposalAnswer(['T-1', 'T-2', 'T-3'], 'all')).toEqual({
      approved: ['T-1', 'T-2', 'T-3'],
      rejected: [],
      note: '',
    });
    expect(resolveProposalAnswer(['T-1', 'T-2'], 'none')).toEqual({
      approved: [],
      rejected: ['T-1', 'T-2'],
      note: '',
    });
    expect(resolveProposalAnswer(['T-1', 'T-2', 'T-3'], '1,3 please')).toEqual({
      approved: ['T-1', 'T-3'],
      rejected: ['T-2'],
      note: 'please',
    });
  });

  it('rebuilds a stale batch after renotifyHours', () => {
    const listed = ['T-1'];
    const current = ['T-1', 'T-2'];
    expect(
      shouldRebuildBatch(
        onboarding,
        listed,
        current,
        '2026-11-09T10:00:00.000Z',
        Date.parse('2026-11-09T11:00:00.000Z'),
      ),
    ).toBe('keep');
    expect(
      shouldRebuildBatch(
        onboarding,
        listed,
        current,
        '2026-11-09T10:00:00.000Z',
        Date.parse('2026-11-09T14:00:00.000Z'),
      ),
    ).toBe('rebuild');
  });
});

describe('judgeAccuracy', () => {
  it('scores shadow agreement against owner answers', () => {
    const stats = judgeAccuracy([
      {
        shadowVerdict: 'decided',
        shadowAgree: 'yes',
        answeredBy: 'owner',
        agent: 'lead',
      },
      {
        shadowVerdict: 'hold',
        shadowAgree: 'no',
        answeredBy: 'owner',
        agent: 'lead',
      },
      { shadowVerdict: 'decided', answeredBy: 'judge' },
    ]);
    expect(stats.samples).toBe(2);
    expect(stats.scored).toBe(2);
    expect(stats.agreed).toBe(1);
    expect(stats.accuracy).toBe(0.5);
  });
});
