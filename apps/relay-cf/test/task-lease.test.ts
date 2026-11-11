import { env, runInDurableObject } from 'cloudflare:test';
import { describe, expect, it, beforeEach } from 'vitest';
import type { Hub } from '../src/hub.ts';
import { TaskLeases } from '../src/task-lease.ts';

const hub = () => env.HUB.getByName('hub');

beforeEach(async () => {
  await runInDurableObject(hub(), async (_i: Hub, state) => {
    state.storage.sql.exec(`CREATE TABLE IF NOT EXISTS task_leases (
      task_id TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      until_ms INTEGER NOT NULL,
      version INTEGER NOT NULL
    )`);
    state.storage.sql.exec(`DELETE FROM task_leases`);
  });
});

describe('TaskLeases', () => {
  it('claims, blocks the other device, renews, releases', async () => {
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      const leases = new TaskLeases(state.storage.sql);
      leases.init();
      const now = 1_000_000;
      const a = leases.claim('T-0001', 'dev-a', 60_000, now);
      expect(a.ok).toBe(true);
      const blocked = leases.claim('T-0001', 'dev-b', 60_000, now + 1);
      expect(blocked.ok).toBe(false);
      if (!blocked.ok) expect(blocked.holder).toBe('dev-a');
      const renewed = leases.claim('T-0001', 'dev-a', 60_000, now + 10);
      expect(renewed.ok).toBe(true);
      const expired = leases.claim('T-0001', 'dev-b', 60_000, now + 120_000);
      expect(expired.ok).toBe(true);
      if (expired.ok) expect(expired.deviceId).toBe('dev-b');
      const released = leases.release('T-0001', 'dev-b', now + 120_001);
      expect(released.ok).toBe(true);
      expect(leases.get('T-0001')).toBeNull();
    });
  });
});
