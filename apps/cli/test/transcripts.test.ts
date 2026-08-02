/**
 * Reading the agent's own transcripts.
 *
 * This is the source for both exports and the token report, and both fail *quietly*
 * when wrong — a usage total that silently skips half the sessions still renders a
 * plausible-looking number, and a chunked export that mangles a boundary produces a
 * file nobody notices is broken until they open it.
 *
 * HOME is isolated: these tests must not read (or report on) the real ~/.claude.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as transcripts from '../src/transcripts.ts';

let fakeHome: string;
let realHome: string | undefined;
let projectsDir: string;

/** The module reads HOME per call, so one import serves every test. */
const load = async (): Promise<typeof transcripts> => transcripts;

/** One assistant line with usage, as the SDK writes it. */
const assistantLine = (opts: {
  model: string;
  timestamp: string;
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheCreate?: number;
  text?: string;
}): string =>
  JSON.stringify({
    type: 'assistant',
    timestamp: opts.timestamp,
    message: {
      role: 'assistant',
      model: opts.model,
      content: [{ type: 'text', text: opts.text ?? 'ok' }],
      usage: {
        input_tokens: opts.input ?? 0,
        output_tokens: opts.output ?? 0,
        cache_read_input_tokens: opts.cacheRead ?? 0,
        cache_creation_input_tokens: opts.cacheCreate ?? 0,
      },
    },
  });

const userLine = (text: string, cwd: string, timestamp: string): string =>
  JSON.stringify({ type: 'user', cwd, timestamp, message: { role: 'user', content: [{ type: 'text', text }] } });

function writeTranscript(project: string, sessionId: string, lines: string[]): string {
  const dir = join(projectsDir, project);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${sessionId}.jsonl`);
  writeFileSync(path, lines.join('\n') + '\n');
  return path;
}

beforeEach(() => {
  realHome = process.env.HOME;
  fakeHome = mkdtempSync(join(tmpdir(), 'agents-transcripts-'));
  process.env.HOME = fakeHome;
  projectsDir = join(fakeHome, '.claude', 'projects');
  mkdirSync(projectsDir, { recursive: true });
});

afterEach(() => {
  if (realHome === undefined) delete process.env.HOME;
  else process.env.HOME = realHome;
  rmSync(fakeHome, { recursive: true, force: true });
});

describe('logIndex', () => {
  it('lists transcripts newest first, with the first prompt as the title', async () => {
    const { logIndex } = await load();
    writeTranscript('-Users-me-alpha', 'aaa', [userLine('build the thing', '/Users/me/alpha', '2026-08-01T10:00:00Z')]);
    await new Promise((r) => setTimeout(r, 10)); // distinct mtimes
    writeTranscript('-Users-me-beta', 'bbb', [userLine('fix the bug', '/Users/me/beta', '2026-08-02T10:00:00Z')]);

    const res = await logIndex(undefined, new Set());
    expect(res.k).toBe('log.index');
    if (res.k !== 'log.index') return;
    expect(res.entries.map((e) => e.id)).toEqual(['bbb', 'aaa']);
    expect(res.entries[0].title).toBe('fix the bug');
    expect(res.entries[0].cwd).toBe('/Users/me/beta');
    expect(res.entries[0].agent).toBe('claude');
  });

  it('marks which sessions agents started', async () => {
    const { logIndex } = await load();
    writeTranscript('-p', 'mine', [userLine('a', '/p', '2026-08-01T10:00:00Z')]);
    writeTranscript('-p', 'theirs', [userLine('b', '/p', '2026-08-01T10:00:00Z')]);

    const res = await logIndex(undefined, new Set(['mine']));
    if (res.k !== 'log.index') throw new Error('wrong kind');
    expect(res.entries.find((e) => e.id === 'mine')?.viaAgents).toBe(true);
    expect(res.entries.find((e) => e.id === 'theirs')?.viaAgents).toBe(false);
  });

  it('survives a transcript with no parseable prompt', async () => {
    const { logIndex } = await load();
    writeTranscript('-p', 'broken', ['not json at all', '{"type":"queue-operation"}']);
    const res = await logIndex(undefined, new Set());
    if (res.k !== 'log.index') throw new Error('wrong kind');
    expect(res.entries[0].title).toBe('(no prompt)');
  });

  it('returns an empty list when the machine has no transcripts at all', async () => {
    const { logIndex } = await load();
    rmSync(join(fakeHome, '.claude'), { recursive: true, force: true });
    const res = await logIndex(undefined, new Set());
    if (res.k !== 'log.index') throw new Error('wrong kind');
    expect(res.entries).toEqual([]);
  });

  it('honours the limit', async () => {
    const { logIndex } = await load();
    for (let i = 0; i < 5; i++) writeTranscript('-p', `s${i}`, [userLine(`p${i}`, '/p', '2026-08-01T10:00:00Z')]);
    const res = await logIndex(2, new Set());
    if (res.k !== 'log.index') throw new Error('wrong kind');
    expect(res.entries).toHaveLength(2);
  });
});

describe('logRead', () => {
  it('returns the file base64-encoded, with a null cursor on the last chunk', async () => {
    const { logRead } = await load();
    const line = userLine('hello', '/p', '2026-08-01T10:00:00Z');
    const path = writeTranscript('-p', 'sss', [line]);

    const res = await logRead(path);
    if (res.k !== 'log.read') throw new Error('wrong kind');
    expect(res.nextCursor).toBeNull();
    expect(Buffer.from(res.chunk, 'base64').toString('utf8')).toBe(line + '\n');
  });

  it('rejects a path outside the transcript tree', async () => {
    const { logRead } = await load();
    const outside = join(fakeHome, 'secrets.jsonl');
    writeFileSync(outside, 'nope');
    const res = await logRead(outside);
    expect(res.k).toBe('error');
  });

  it('rejects traversal dressed up as a transcript path', async () => {
    const { logRead } = await load();
    const res = await logRead(join(projectsDir, '..', '..', '.ssh', 'id_rsa.jsonl'));
    expect(res.k).toBe('error');
  });

  it('rejects a file that is not a transcript', async () => {
    const { logRead } = await load();
    const path = join(projectsDir, '-p', 'notes.txt');
    mkdirSync(join(projectsDir, '-p'), { recursive: true });
    writeFileSync(path, 'hi');
    expect((await logRead(path)).k).toBe('error');
  });

  it('reports a missing transcript rather than throwing', async () => {
    const { logRead } = await load();
    const res = await logRead(join(projectsDir, '-p', 'gone.jsonl'));
    expect(res.k).toBe('error');
  });

  it('round-trips multi-byte text across a chunk boundary', async () => {
    const { logRead } = await load();
    // Long enough to span several chunks, and every line has characters that
    // would break if a chunk were decoded to a string on its own.
    const lines = Array.from({ length: 4000 }, (_, i) => userLine(`中文测试 ${i} 🎤`, '/p', '2026-08-01T10:00:00Z'));
    const path = writeTranscript('-p', 'big', lines);

    let cursor: number | null = 0;
    const parts: Buffer[] = [];
    let chunks = 0;
    while (cursor !== null) {
      const res = await logRead(path, cursor);
      if (res.k !== 'log.read') throw new Error('wrong kind');
      parts.push(Buffer.from(res.chunk, 'base64'));
      cursor = res.nextCursor;
      chunks++;
    }
    expect(chunks).toBeGreaterThan(1); // the boundary case is actually exercised
    expect(Buffer.concat(parts).toString('utf8')).toBe(lines.join('\n') + '\n');
  });
});

describe('usageStats', () => {
  it('adds up tokens per day and model across every session on the machine', async () => {
    const { usageStats } = await load();
    const today = new Date().toISOString();
    writeTranscript('-p-one', 's1', [
      assistantLine({ model: 'claude-opus-5', timestamp: today, input: 10, output: 5, cacheRead: 100 }),
      assistantLine({ model: 'claude-opus-5', timestamp: today, input: 20, output: 7, cacheCreate: 50 }),
    ]);
    writeTranscript('-p-two', 's2', [
      assistantLine({ model: 'claude-haiku-4-5', timestamp: today, input: 1, output: 2 }),
    ]);

    const res = await usageStats(30);
    if (res.k !== 'usage.stats') throw new Error('wrong kind');
    const opus = res.rows.find((r) => r.model === 'claude-opus-5');
    expect(opus).toMatchObject({
      inputTokens: 30,
      outputTokens: 12,
      cacheReadTokens: 100,
      cacheCreationTokens: 50,
      sessions: 1,
      agent: 'claude',
    });
    expect(res.rows.find((r) => r.model === 'claude-haiku-4-5')?.inputTokens).toBe(1);
    expect(res.scannedSessions).toBe(2);
    expect(res.truncated).toBe(false);
  });

  it('counts distinct sessions, not messages', async () => {
    const { usageStats } = await load();
    const today = new Date().toISOString();
    for (const id of ['a', 'b', 'c']) {
      writeTranscript('-p', id, [
        assistantLine({ model: 'm', timestamp: today, input: 1 }),
        assistantLine({ model: 'm', timestamp: today, input: 1 }),
      ]);
    }
    const res = await usageStats(30);
    if (res.k !== 'usage.stats') throw new Error('wrong kind');
    expect(res.rows[0].sessions).toBe(3);
    expect(res.rows[0].inputTokens).toBe(6);
  });

  it('buckets by day', async () => {
    const { usageStats } = await load();
    const now = Date.now();
    writeTranscript('-p', 's', [
      assistantLine({ model: 'm', timestamp: new Date(now).toISOString(), input: 1 }),
      assistantLine({ model: 'm', timestamp: new Date(now - 86_400_000).toISOString(), input: 2 }),
    ]);
    const res = await usageStats(30);
    if (res.k !== 'usage.stats') throw new Error('wrong kind');
    expect(res.rows).toHaveLength(2);
    // Newest day first.
    expect(res.rows[0].day > res.rows[1].day).toBe(true);
  });

  it('ignores lines without usage, and malformed ones', async () => {
    const { usageStats } = await load();
    const today = new Date().toISOString();
    writeTranscript('-p', 's', [
      userLine('hi', '/p', today),
      '{"usage": broken json',
      JSON.stringify({ type: 'assistant', timestamp: today, message: { model: 'm' } }), // no usage
      assistantLine({ model: 'm', timestamp: today, input: 4 }),
    ]);
    const res = await usageStats(30);
    if (res.k !== 'usage.stats') throw new Error('wrong kind');
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0].inputTokens).toBe(4);
  });

  it('excludes transcripts older than the window', async () => {
    const { usageStats } = await load();
    const old = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const path = writeTranscript('-p', 'stale', [assistantLine({ model: 'm', timestamp: old, input: 999 })]);
    // The filter is on file mtime, so age the file itself.
    const { utimesSync } = await import('node:fs');
    const when = new Date(Date.now() - 60 * 86_400_000);
    utimesSync(path, when, when);

    const res = await usageStats(7);
    if (res.k !== 'usage.stats') throw new Error('wrong kind');
    expect(res.rows).toEqual([]);
  });

  it('reports zero rows rather than failing when there is nothing to scan', async () => {
    const { usageStats } = await load();
    const res = await usageStats(7);
    if (res.k !== 'usage.stats') throw new Error('wrong kind');
    expect(res.rows).toEqual([]);
    expect(res.scannedSessions).toBe(0);
  });
});
