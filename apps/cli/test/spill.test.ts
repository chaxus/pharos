import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SPILL_THRESHOLD, spillLargeOutput, workspaceList, workspaceRead } from '../src/spill.ts';

describe('spillLargeOutput & workspace fs', () => {
  it('passes small outputs through unchanged and spills oversized outputs to disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pharos-spill-'));
    expect(spillLargeOutput('short output', 'test', dir)).toBe('short output');

    const huge = 'A'.repeat(SPILL_THRESHOLD + 500) + 'TAIL_MARKER';
    const summary = spillLargeOutput(huge, 'shell', dir);
    expect(summary.length).toBeLessThan(huge.length);
    expect(summary).toContain('bytes spilled');
    expect(summary).toContain('TAIL_MARKER');
  });

  it('lists and reads files inside allowed roots and blocks traversal outside', () => {
    const root = mkdtempSync(join(tmpdir(), 'pharos-ws-'));
    const outside = mkdtempSync(join(tmpdir(), 'pharos-out-'));
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'README.md'), '# Hello\n', 'utf8');
    writeFileSync(join(outside, 'secret.txt'), 'nope', 'utf8');

    const listed = workspaceList(root, '', [root]);
    expect(listed.entries.map((e) => e.name)).toEqual(['src', 'README.md']);

    const read = workspaceRead(join(root, 'README.md'), [root]);
    expect(read.content).toBe('# Hello\n');
    expect(read.truncated).toBe(false);

    expect(() => workspaceRead(join(outside, 'secret.txt'), [root])).toThrow(/outside allowed/);
    expect(() => workspaceList(root, '../', [root])).toThrow(/outside allowed/);
  });
});
