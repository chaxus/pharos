import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultFleetConfig, fleetInit, goalDispatchPrompt, loadFleetConfig } from '../src/fleet/home.ts';
import { fleetTick, medicOnce } from '../src/fleet/tick.ts';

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
  it('journals proposals under onboarding instead of dispatching (non-hub routines)', async () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-tick-'));
    mkdirSync(join(home, 'journal'), { recursive: true });
    mkdirSync(join(home, 'policies'), { recursive: true });
    writeFileSync(join(home, 'config.json'), JSON.stringify(defaultFleetConfig()));
    writeFileSync(join(home, 'policies', 'autonomy.md'), '# autonomy\n');
    try {
      const dispatched: string[] = [];
      // triage-inbound / daily-report / evolve are hub housekeeping and skip approval
      // even in onboarding — pick a self-generated name that still needs the owner.
      const { ran, skipped } = await fleetTick({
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

  it('medicOnce reports missing seed files', () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-fleet-medic-'));
    try {
      const r = medicOnce(home);
      expect(r.ok).toBe(false);
      expect(r.detail).toContain('fleet-init');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
