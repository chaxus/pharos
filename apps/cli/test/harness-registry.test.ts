import { describe, expect, it } from 'vitest';
import { HarnessRegistry, expandHome } from '../src/harness-registry.ts';

describe('HarnessRegistry', () => {
  it('expands leading tilde paths cleanly', () => {
    expect(expandHome('~', '/Users/me')).toBe('/Users/me');
    expect(expandHome('~/repo', '/Users/me')).toBe('/Users/me/repo');
    expect(expandHome('/abs/path', '/Users/me')).toBe('/abs/path');
  });

  it('advertises claude, auto-detected cursor, and configured ACP harnesses without duplicates', () => {
    const reg = new HarnessRegistry({ cursorBin: '/usr/local/bin/cursor-agent' });
    const list = reg.summaries({
      codex: { label: 'Codex', command: 'codex-acp', args: [] },
    });
    expect(list.map((h) => h.name)).toEqual(['claude', 'cursor', 'codex']);
  });

  it('rejects missing or unknown harness names loudly', () => {
    const reg = new HarnessRegistry({ cursorBin: null });
    expect(() =>
      reg.createHost({
        sessionId: 's1',
        cwdInput: '/tmp',
        config: { url: 'http://127.0.0.1:8787', key: 'k' },
        emit: () => {},
        onPersistSession: () => {},
      }),
    ).toThrow(/No agent selected/);

    expect(() =>
      reg.createHost({
        sessionId: 's1',
        cwdInput: '/tmp',
        config: { url: 'http://127.0.0.1:8787', key: 'k' },
        harnessName: 'nonexistent',
        emit: () => {},
        onPersistSession: () => {},
      }),
    ).toThrow(/Unknown harness/);
  });
});
