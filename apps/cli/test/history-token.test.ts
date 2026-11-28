import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  assertHistoryAccess,
  mintHistoryToken,
  tokensMatch,
  writeHistoryToken,
  HISTORY_ACCESS_DENIED,
  HISTORY_NOT_CONFIGURED,
} from '../src/history-token.ts';
import { runHistoryGrant } from '../src/history-grant.ts';

describe('history token', () => {
  it('tokensMatch is length-safe and exact', () => {
    expect(tokensMatch('abc', 'abc')).toBe(true);
    expect(tokensMatch('abc', 'abd')).toBe(false);
    expect(tokensMatch('abc', 'ab')).toBe(false);
    expect(tokensMatch('abc', undefined)).toBe(false);
  });

  it('assertHistoryAccess requires a configured matching token', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agents-hist-'));
    const path = join(dir, 'history-token');
    try {
      expect(() => assertHistoryAccess('x', path)).toThrow(HISTORY_NOT_CONFIGURED);
      const token = mintHistoryToken();
      writeHistoryToken(token, path);
      expect(() => assertHistoryAccess(undefined, path)).toThrow(HISTORY_ACCESS_DENIED);
      expect(() => assertHistoryAccess('nope', path)).toThrow(HISTORY_ACCESS_DENIED);
      expect(() => assertHistoryAccess(token, path)).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('history-grant prints once and refuses to re-show without --rotate', () => {
    const dir = mkdtempSync(join(tmpdir(), 'agents-grant-'));
    const path = join(dir, 'history-token');
    const lines: string[] = [];
    try {
      const code = runHistoryGrant({ tokenPath: path, print: (l) => lines.push(l) });
      expect(code).toBe(0);
      expect(lines[0]).toMatch(/^[0-9a-f]{64}$/);
      lines.length = 0;
      runHistoryGrant({ tokenPath: path, print: (l) => lines.push(l) });
      expect(lines.join('\n')).toMatch(/already set/);
      expect(lines.join('\n')).not.toMatch(/^[0-9a-f]{64}$/m);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
