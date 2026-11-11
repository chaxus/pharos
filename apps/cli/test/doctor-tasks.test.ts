import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { doctorReport } from '../src/fleet/doctor.ts';
import { addTask, decideLocal, listOpenDecisions } from '../src/fleet/tasks.ts';
import { defaultFleetConfig } from '../src/fleet/home.ts';

describe('doctorReport', () => {
  it('fails when relay auth is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agents-doctor-'));
    try {
      const r = doctorReport({
        configPath: join(dir, 'missing.json'),
        fleetHome: join(dir, 'fleet'),
        fleetConfigPath: join(dir, 'fleet', 'config.json'),
        env: {},
      });
      expect(r.ok).toBe(false);
      expect(r.checks.find((c) => c.id === 'relay')?.ok).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes relay check with env url+key and never echoes the key', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agents-doctor-'));
    try {
      const r = doctorReport({
        configPath: join(dir, 'missing.json'),
        fleetHome: join(dir, 'fleet'),
        fleetConfigPath: join(dir, 'fleet', 'config.json'),
        env: { AGENTS_URL: 'https://relay.example.com', AGENTS_KEY: 'super-secret' },
      });
      expect(r.ok).toBe(true);
      expect(JSON.stringify(r)).not.toContain('super-secret');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('addTask / decideLocal', () => {
  it('creates T-ids and closes decisions', () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-tasks-'));
    mkdirSync(join(home, 'policies'), { recursive: true });
    writeFileSync(join(home, 'config.json'), JSON.stringify(defaultFleetConfig()));
    writeFileSync(join(home, 'policies', 'autonomy.md'), '# a\n');
    mkdirSync(join(home, 'decisions', 'open'), { recursive: true });
    writeFileSync(join(home, 'decisions', 'open', 'D-0001.md'), '# open\n');
    try {
      const a = addTask('Fix flaky hub test', home);
      expect(a.id).toMatch(/^T-\d{4}$/);
      expect(existsSync(a.path)).toBe(true);
      expect(listOpenDecisions(home)).toEqual(['D-0001']);
      const d = decideLocal('D-0001', 'A', home);
      expect(d.answer).toBe('A');
      expect(existsSync(join(home, 'decisions', 'closed', 'D-0001.md'))).toBe(true);
      expect(existsSync(join(home, 'decisions', 'open', 'D-0001.md'))).toBe(false);
      expect(readFileSync(d.path, 'utf8')).toContain('answer: A');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
