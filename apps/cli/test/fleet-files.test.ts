import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureChannelsDir, fleetList, fleetRead, fleetWrite } from '../src/fleet/files.ts';

describe('fleet files', () => {
  it('lists, reads and writes under allowed roots only', () => {
    const home = mkdtempSync(join(tmpdir(), 'agents-ff-'));
    try {
      ensureChannelsDir(home);
      const listed = fleetList('channels', home);
      expect(listed.some((e) => e.path === 'channels/README.md')).toBe(true);
      fleetWrite('memory/taste.md', '# taste\nok\n', home);
      expect(fleetRead('memory/taste.md', home).content).toContain('ok');
      expect(fleetList('memory', home).map((e) => e.path)).toContain('memory/taste.md');
      expect(() => fleetWrite('../escape.md', 'x', home)).toThrow();
      expect(() => fleetRead('secrets/key.txt', home)).toThrow();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
