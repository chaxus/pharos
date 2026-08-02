/**
 * Session export.
 *
 * The failure mode here is quiet: a transcript that renders as *almost* valid Markdown,
 * or a CSV with an unescaped comma, produces a file that looks fine in the download bar
 * and is wrong when opened. So the awkward inputs are pinned — backticks in a command,
 * commas and quotes in a cell, a half-written last line.
 */
import { describe, it, expect } from 'vitest';
import { transcriptToMarkdown, usageToCsv, exportFilename } from '../web/lib/export.ts';

const line = (row: unknown): string => JSON.stringify(row);

const user = (text: string): string =>
  line({
    type: 'user',
    cwd: '/Users/me/app',
    timestamp: '2026-08-02T10:00:00Z',
    message: { role: 'user', content: [{ type: 'text', text }] },
  });

const assistant = (blocks: unknown[], usage?: Record<string, number>): string =>
  line({
    type: 'assistant',
    timestamp: '2026-08-02T10:00:05Z',
    message: { role: 'assistant', model: 'claude-opus-5', content: blocks, usage },
  });

describe('transcriptToMarkdown', () => {
  it('renders prompts and replies with a header', () => {
    const raw = [user('build it'), assistant([{ type: 'text', text: 'done' }])].join('\n');
    const { markdown, totals } = transcriptToMarkdown(raw, 'my session');

    expect(markdown).toContain('# my session');
    expect(markdown).toContain('/Users/me/app');
    expect(markdown).toContain('build it');
    expect(markdown).toContain('done');
    expect(markdown).toContain('claude-opus-5');
    expect(totals.messages).toBe(2);
  });

  it('adds up tokens across the session', () => {
    const raw = [
      assistant([{ type: 'text', text: 'a' }], { input_tokens: 10, output_tokens: 3, cache_read_input_tokens: 500 }),
      assistant([{ type: 'text', text: 'b' }], { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 100 }),
    ].join('\n');
    const { totals } = transcriptToMarkdown(raw, 't');
    expect(totals).toMatchObject({ inputTokens: 15, outputTokens: 5, cacheReadTokens: 600 });
  });

  it('fences a tool command so newlines cannot break out of the document', () => {
    const raw = assistant([{ type: 'tool_use', name: 'Bash', input: { command: 'echo `date`\nls' } }]);
    const { markdown } = transcriptToMarkdown(raw, 't');
    expect(markdown).toContain('**🔧 Bash**');
    // A lone backtick is safely inside a three-tick fence.
    expect(markdown).toContain('```\necho `date`\nls\n```');
  });

  it('widens the fence past the longest backtick run in the command', () => {
    const raw = assistant([{ type: 'tool_use', name: 'Bash', input: { command: 'cat <<EOF\n```\nEOF' } }]);
    const { markdown } = transcriptToMarkdown(raw, 't');
    expect(markdown).toContain('````\ncat <<EOF\n```\nEOF\n````');
  });

  it('skips a half-written trailing line instead of throwing', () => {
    const raw = user('hello') + '\n{"type":"assistant","mess';
    const { markdown, totals } = transcriptToMarkdown(raw, 't');
    expect(markdown).toContain('hello');
    expect(totals.messages).toBe(1);
  });

  it('leaves out harness tool_result turns, which are not something a person said', () => {
    const raw = [
      user('go'),
      line({
        type: 'user',
        timestamp: '2026-08-02T10:00:03Z',
        message: { role: 'user', content: [{ type: 'tool_result', content: 'file contents' }] },
      }),
    ].join('\n');
    const { markdown, totals } = transcriptToMarkdown(raw, 't');
    expect(markdown).not.toContain('file contents');
    expect(totals.messages).toBe(1);
  });

  it('produces a usable document from an empty transcript', () => {
    const { markdown, totals } = transcriptToMarkdown('', 'nothing');
    expect(markdown).toContain('# nothing');
    expect(totals.messages).toBe(0);
  });
});

describe('usageToCsv', () => {
  it('writes a header row and the values', () => {
    const csv = usageToCsv([
      { day: '2026-08-02', model: 'claude-opus-5', inputTokens: 10 },
      { day: '2026-08-01', model: 'claude-haiku-4-5', inputTokens: 3 },
    ]);
    expect(csv.split('\n')[0]).toBe('day,model,inputTokens');
    expect(csv).toContain('2026-08-02,claude-opus-5,10');
  });

  it('quotes cells containing a comma, a quote or a newline', () => {
    const csv = usageToCsv([{ model: 'a,b', note: 'say "hi"', text: 'one\ntwo' }]);
    expect(csv).toContain('"a,b"');
    expect(csv).toContain('"say ""hi"""');
    expect(csv).toContain('"one\ntwo"');
  });

  it('returns an empty string rather than a lone header for no rows', () => {
    expect(usageToCsv([])).toBe('');
  });
});

describe('exportFilename', () => {
  it('slugifies the title and keeps the extension', () => {
    expect(exportFilename('Fix the Login Bug!', 'md')).toMatch(/^tether-\d{4}-\d{2}-\d{2}-fix-the-login-bug\.md$/);
  });

  it('falls back to a name when the title has nothing usable in it', () => {
    expect(exportFilename('中文标题', 'jsonl')).toMatch(/-session\.jsonl$/);
    expect(exportFilename('', 'md')).toMatch(/-session\.md$/);
  });

  it('caps a very long title', () => {
    const name = exportFilename('a'.repeat(200), 'md');
    expect(name.length).toBeLessThan(70);
  });
});
