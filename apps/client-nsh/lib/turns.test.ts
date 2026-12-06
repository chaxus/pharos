import { expect, test } from 'nsh/test';
import { buildChatBlocks, formatTurnMetrics, summarizeProcess } from './turns';

test('buildChatBlocks groups thinking, tools with output, changed files, and turn metrics', () => {
  const blocks = buildChatBlocks(
    [
      { kind: 'user', text: 'update readme', ts: 1_000 },
      { kind: 'thinking', text: 'Let me edit README.md.', ts: 1_500 },
      { kind: 'tool', id: 't1', tool: 'Edit', summary: 'README.md', ts: 2_000 },
      { kind: 'toolResult', id: 't1', ok: true, output: '@@ -1,1 +1,1 @@\n-old\n+new', ts: 2_500 },
      { kind: 'text', text: '### Done\nUpdated README.', ts: 3_000 },
      {
        kind: 'usage',
        usage: [
          {
            agent: 'acp',
            model: 'Auto',
            inputTokens: 15_900,
            outputTokens: 18,
            cacheReadTokens: 4_200,
            cacheCreationTokens: 0,
          },
        ],
        ts: 5_400,
      },
    ],
    false,
  );
  expect(blocks.map((b) => b.kind)).toEqual(['user', 'process', 'assistant', 'changes', 'metrics']);

  const proc = blocks[1]!;
  if (proc.kind === 'process') {
    expect(proc.active).toBe(false);
    expect(proc.steps[1]!.patch).toContain('@@ -1,1 +1,1 @@');
    expect(summarizeProcess(proc.steps, false, false)).toBe('Thought · 1 tool');
    expect(summarizeProcess(proc.steps, false, true)).toBe('已思考 · 1 次工具调用');
  }

  const chg = blocks[3]!;
  if (chg.kind === 'changes') {
    expect(chg.files.length).toBe(1);
    expect(chg.files[0]!.path).toBe('README.md');
    expect(chg.files[0]!.patch).toContain('+new');
  }

  const met = blocks[4]!;
  if (met.kind === 'metrics') {
    expect(formatTurnMetrics(met.metrics)).toBe('4.4s · in 15.9k · out 18 · cache 21%');
  }
});

test('buildChatBlocks marks trailing process block active while session is running', () => {
  const blocks = buildChatBlocks(
    [
      { kind: 'user', text: 'hi', ts: 1 },
      { kind: 'thinking', text: 'Analyzing…', ts: 2 },
    ],
    true,
  );
  expect(blocks.length).toBe(2);
  expect(blocks[1]!.kind).toBe('process');
  if (blocks[1]!.kind === 'process') {
    expect(blocks[1]!.active).toBe(true);
    expect(blocks[1]!.steps[0]!.state).toBe('running');
  }
});
