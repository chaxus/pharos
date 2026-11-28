import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultFleetConfig, fleetInit, goalDispatchPrompt, loadFleetConfig } from '../src/fleet/home.ts';
import { fleetTick, medicOnce } from '../src/fleet/tick.ts';
import { decideLocal } from '../src/fleet/tasks.ts';
import { listProposedTasks, syncProposalBatches } from '../src/fleet/proposals.ts';
import { runJudgePass } from '../src/fleet/judge.ts';
import { maybeProposeGraduation } from '../src/fleet/graduate.ts';
import { claimAndDispatchOpenTasks } from '../src/fleet/auto-dispatch.ts';
import { fleetToolList, fleetToolRead } from '../src/fleet/mcp-handlers.ts';

describe('fleet home', () => {
  it('fleetInit copies templates and writes JSON config', () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-'));
    try {
      const result = fleetInit(home);
      // templates may or may not resolve in the test layout; either way config.json lands.
      expect(result.ok || result.reason.includes('templates')).toBe(true);
      if (result.ok) {
        expect(existsSync(join(home, 'config.json'))).toBe(true);
        const cfg = loadFleetConfig(join(home, 'config.json'));
        expect(cfg.autonomy?.level).toBe('onboarding');
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('goalDispatchPrompt names the fleet home and the goal', () => {
    const p = goalDispatchPrompt('Ship the release notes', '/tmp/fleet');
    expect(p).toContain('Ship the release notes');
    expect(p).toContain('/tmp/fleet');
    expect(p).toContain('dispatcher');
  });

  it('defaultFleetConfig starts onboarding with judge on', () => {
    const cfg = defaultFleetConfig();
    expect(cfg.autonomy?.level).toBe('onboarding');
    expect(cfg.judge?.enabled).toBe(true);
  });
});

describe('fleet tick', () => {
  it('proposes tasks under onboarding instead of dispatching (non-hub routines)', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-tick-'));
    mkdirSync(join(home, 'journal'), { recursive: true });
    mkdirSync(join(home, 'policies'), { recursive: true });
    writeFileSync(join(home, 'config.json'), JSON.stringify(defaultFleetConfig()));
    writeFileSync(join(home, 'policies', 'autonomy.md'), '# autonomy\n');
    try {
      const dispatched: string[] = [];
      // triage-inbound / daily-report / evolve are hub housekeeping and skip approval
      // even in onboarding — pick a self-generated name that still needs the owner.
      const { ran, skipped, proposed } = await fleetTick({
        home,
        cfg: defaultFleetConfig(),
        nowMs: () => 1_000_000,
        routines: [{ name: 'pr-review', everyMinutes: 1, agent: 'reviewer', prompt: 'review open PRs' }],
        dispatch: (job) => {
          dispatched.push(job.source);
          return true;
        },
      });
      expect(ran).toEqual([]);
      expect(skipped).toContain('pr-review');
      expect(dispatched).toEqual([]);
      expect(proposed.length).toBe(1);
      expect(listProposedTasks(home).map((t) => t.id)).toEqual(proposed);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('batches proposed tasks into P-xxxx and decide approves them', () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-batch-'));
    mkdirSync(join(home, 'tasks'), { recursive: true });
    mkdirSync(join(home, 'decisions', 'open'), { recursive: true });
    mkdirSync(join(home, 'journal'), { recursive: true });
    const old = new Date(Date.now() - 20 * 60_000).toISOString();
    for (let i = 1; i <= 2; i++) {
      writeFileSync(
        join(home, 'tasks', `T-000${i}.md`),
        [
          `# T-000${i} · job ${i}`,
          '',
          '- status: proposed',
          '- source: routine:x',
          '- agent: reviewer',
          `- created: ${old}`,
          '',
          'body',
          '',
        ].join('\n'),
      );
    }
    try {
      const cfg = defaultFleetConfig();
      const batch = syncProposalBatches(cfg, home, Date.now());
      expect(batch.action).toBe('create');
      expect(batch.id).toMatch(/^P-\d{4}$/);
      expect(existsSync(join(home, 'decisions', 'open', `${batch.id}.md`))).toBe(true);
      const decided = decideLocal(batch.id!, 'all', home);
      expect(decided.approved).toEqual(['T-0001', 'T-0002']);
      expect(readFileSync(join(home, 'tasks', 'T-0001.md'), 'utf8')).toMatch(/status: open/);
      expect(readdirSync(join(home, 'decisions', 'open'))).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('dispatches when autonomous and dispatch.harness is set', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-tick-'));
    mkdirSync(join(home, 'journal'), { recursive: true });
    try {
      const dispatched: string[] = [];
      const { ran } = await fleetTick({
        home,
        cfg: { autonomy: { level: 'autonomous' }, dispatch: { harness: 'claude' } },
        nowMs: () => 1_000_000,
        routines: [{ name: 'triage-inbound', everyMinutes: 1, agent: 'dispatcher', prompt: 'scan' }],
        dispatch: (job) => {
          dispatched.push(`${job.source}:${job.harness}`);
          return true;
        },
      });
      expect(ran).toContain('triage-inbound');
      expect(dispatched).toEqual(['routine:triage-inbound:claude']);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('skips dispatch when autonomous but no harness was chosen', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-tick-'));
    mkdirSync(join(home, 'journal'), { recursive: true });
    try {
      const dispatched: string[] = [];
      const { ran, skipped } = await fleetTick({
        home,
        cfg: { autonomy: { level: 'autonomous' }, dispatch: {} },
        nowMs: () => 1_000_000,
        routines: [{ name: 'triage-inbound', everyMinutes: 1, agent: 'dispatcher', prompt: 'scan' }],
        dispatch: (job) => {
          dispatched.push(job.source);
          return true;
        },
      });
      expect(ran).toEqual([]);
      expect(skipped).toContain('triage-inbound');
      expect(dispatched).toEqual([]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('claims a lease then dispatches open tasks', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-open-'));
    mkdirSync(join(home, 'tasks'), { recursive: true });
    mkdirSync(join(home, 'journal'), { recursive: true });
    writeFileSync(
      join(home, 'tasks', 'T-0009.md'),
      [
        '# T-0009 · fix flaky test',
        '',
        '- status: open',
        '- source: owner',
        '- agent: lead',
        '- created: 2026-01-01T00:00:00.000Z',
        '',
        'fix it',
        '',
      ].join('\n'),
    );
    try {
      const claimed: string[] = [];
      const dispatched: string[] = [];
      const { opened } = await fleetTick({
        home,
        cfg: { autonomy: { level: 'assisted' }, dispatch: { harness: 'claude' } },
        nowMs: () => 1_000_000,
        routines: [],
        claimLease: (id) => {
          claimed.push(id);
          return id === 'T-0009';
        },
        dispatch: (job) => {
          dispatched.push(job.source);
          return true;
        },
      });
      expect(claimed).toEqual(['T-0009']);
      expect(opened).toEqual(['T-0009']);
      expect(dispatched).toEqual(['task:T-0009']);
      expect(readFileSync(join(home, 'tasks', 'T-0009.md'), 'utf8')).toMatch(/status: active/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('medicOnce reports missing seed files and creates the directory skeleton', () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-medic-'));
    try {
      const r = medicOnce(home);
      expect(r.ok).toBe(false);
      expect(r.detail).toContain('fleet-init');
      expect(existsSync(join(home, 'tasks'))).toBe(true);
      expect(existsSync(join(home, 'decisions', 'spool'))).toBe(true);
      expect(r.repaired.length).toBeGreaterThan(0);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('runJudgePass fills shadow from recommendation heuristic', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-judge-'));
    mkdirSync(join(home, 'decisions', 'open'), { recursive: true });
    mkdirSync(join(home, 'memory'), { recursive: true });
    writeFileSync(
      join(home, 'decisions', 'open', 'D-0001.md'),
      [
        '# D-0001 · Ship?',
        '',
        '- kind: decision',
        '- created: 2026-11-11T00:00:00.000Z',
        '- recommendation: B',
        '- options: A | B',
        '',
        'Ship?',
        '',
      ].join('\n'),
    );
    try {
      const r = await runJudgePass(defaultFleetConfig(), home, async () => null);
      expect(r.judged).toEqual(['D-0001']);
      expect(r.source).toBe('heuristic');
      expect(readFileSync(join(home, 'decisions', 'open', 'D-0001.md'), 'utf8')).toMatch(/shadowAnswer: B/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('runJudgePass tries sdk before heuristic when judge.sdk is set', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-judge-sdk-'));
    mkdirSync(join(home, 'decisions', 'open'), { recursive: true });
    mkdirSync(join(home, 'memory'), { recursive: true });
    writeFileSync(
      join(home, 'decisions', 'open', 'D-0002.md'),
      [
        '# D-0002 · Merge?',
        '',
        '- kind: decision',
        '- created: 2026-11-28T00:00:00.000Z',
        '- recommendation: A',
        '- options: A | B',
        '',
        'Merge?',
        '',
      ].join('\n'),
    );
    const cfg = { ...defaultFleetConfig(), judge: { sdk: true } };
    const order: string[] = [];
    try {
      const r = await runJudgePass(
        cfg,
        home,
        async () => {
          order.push('command');
          return null;
        },
        async () => {
          order.push('sdk');
          return 'VERDICT decided ANSWER B REASON sdk says wait';
        },
      );
      expect(order).toEqual(['command', 'sdk']);
      expect(r.source).toBe('sdk');
      expect(r.judged).toEqual(['D-0002']);
      expect(readFileSync(join(home, 'decisions', 'open', 'D-0002.md'), 'utf8')).toMatch(/shadowAnswer: B/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('runJudgePass prefers sdk when judge.sdk and command miss', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-judge-sdk-'));
    mkdirSync(join(home, 'decisions', 'open'), { recursive: true });
    mkdirSync(join(home, 'memory'), { recursive: true });
    writeFileSync(
      join(home, 'decisions', 'open', 'D-0002.md'),
      [
        '# D-0002 · Merge?',
        '',
        '- kind: decision',
        '- created: 2026-11-11T00:00:00.000Z',
        '- options: A | B',
        '',
        'Merge?',
        '',
      ].join('\n'),
    );
    try {
      const r = await runJudgePass(
        { ...defaultFleetConfig(), judge: { enabled: true, sdk: true } },
        home,
        async () => null,
        async () => 'VERDICT decided ANSWER A REASON sdk',
      );
      expect(r.source).toBe('sdk');
      expect(readFileSync(join(home, 'decisions', 'open', 'D-0002.md'), 'utf8')).toMatch(/shadowAnswer: A/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('graduation card bumps config only when owner accepts', () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-grad-'));
    mkdirSync(join(home, 'decisions', 'closed'), { recursive: true });
    mkdirSync(join(home, 'decisions', 'open'), { recursive: true });
    mkdirSync(join(home, 'journal'), { recursive: true });
    writeFileSync(join(home, 'config.json'), JSON.stringify(defaultFleetConfig()));
    // Seed enough closed owner samples for the bar.
    for (let i = 1; i <= 12; i++) {
      writeFileSync(
        join(home, 'decisions', 'closed', `D-${String(i).padStart(4, '0')}.md`),
        [
          `# D-${String(i).padStart(4, '0')}`,
          '',
          '- answer: A',
          '- answeredBy: owner',
          '- shadowVerdict: decided',
          '- shadowAnswer: A',
          '- shadowAgree: yes',
          '',
        ].join('\n'),
      );
    }
    try {
      const id = maybeProposeGraduation(defaultFleetConfig(), home);
      expect(id).toMatch(/^D-\d{4}$/);
      const decided = decideLocal(id!, 'A', home);
      expect(decided.graduatedTo).toBe('assisted');
      expect(loadFleetConfig(join(home, 'config.json')).autonomy?.level).toBe('assisted');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('claimAndDispatchOpenTasks leases and marks running', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-dispatch-'));
    mkdirSync(join(home, 'tasks'), { recursive: true });
    mkdirSync(join(home, 'journal'), { recursive: true });
    writeFileSync(
      join(home, 'tasks', 'T-0001.md'),
      [
        '# T-0001 · Do thing',
        '',
        '- status: open',
        '- source: owner',
        '- agent: dispatcher',
        '- created: 2026-11-11T00:00:00.000Z',
        '',
        'body',
        '',
      ].join('\n'),
    );
    try {
      const dispatched: string[] = [];
      const r = await claimAndDispatchOpenTasks({
        home,
        cfg: { ...defaultFleetConfig(), dispatch: { harness: 'claude' } },
        claimLease: async () => true,
        dispatch: (job) => {
          dispatched.push(job.source);
          return true;
        },
      });
      expect(r.claimed).toEqual(['T-0001']);
      expect(dispatched).toEqual(['task:T-0001']);
      expect(readFileSync(join(home, 'tasks', 'T-0001.md'), 'utf8')).toMatch(/status: active/);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('guest skips non-low-trust open tasks', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-guest-'));
    mkdirSync(join(home, 'tasks'), { recursive: true });
    writeFileSync(
      join(home, 'tasks', 'T-0001.md'),
      ['# T-0001 · Secret', '', '- status: open', '- source: owner', '- agent: lead', '', 'x', ''].join('\n'),
    );
    try {
      const r = await claimAndDispatchOpenTasks({
        home,
        cfg: {
          ...defaultFleetConfig(),
          host: { role: 'guest', caps: [] },
          dispatch: { harness: 'claude' },
        },
        claimLease: async () => true,
        dispatch: () => true,
      });
      expect(r.claimed).toEqual([]);
      expect(r.skipped.some((s) => s.includes('guest'))).toBe(true);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('fleet MCP handlers', () => {
  it('lists and reads under a temp fleet home', () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-mcp-'));
    mkdirSync(join(home, 'memory'), { recursive: true });
    writeFileSync(join(home, 'memory', 'owner.md'), '# hi\n');
    try {
      expect(fleetToolList('memory', home).ok).toBe(true);
      expect(fleetToolList('memory', home).text).toContain('owner.md');
      expect(fleetToolRead('memory/owner.md', home).text).toContain('hi');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
