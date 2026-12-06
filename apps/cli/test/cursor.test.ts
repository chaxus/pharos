import { describe, expect, it } from 'vitest';
import { parseCursorLine } from '../src/cursor.ts';

describe('parseCursorLine', () => {
  it('extracts session_id and model from init event', () => {
    const parsed = parseCursorLine(
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 'abc-123', model: 'sonnet-4' }),
    );
    expect(parsed?.sessionId).toBe('abc-123');
    expect(parsed?.model).toBe('sonnet-4');
    expect(parsed?.events).toEqual([]);
  });

  it('translates thinking deltas and streaming vs final assistant lines', () => {
    const think = parseCursorLine(JSON.stringify({ type: 'thinking', subtype: 'delta', text: 'Plan…' }), 10);
    expect(think?.events).toEqual([{ kind: 'thinking', text: 'Plan…', ts: 10 }]);

    const delta = parseCursorLine(
      JSON.stringify({
        type: 'assistant',
        timestamp_ms: 100,
        message: { role: 'assistant', content: [{ type: 'text', text: 'OK' }] },
      }),
      20,
    );
    expect(delta?.isAssistantDelta).toBe(true);
    expect(delta?.events).toEqual([{ kind: 'text', text: 'OK', ts: 20 }]);

    const finalLine = parseCursorLine(
      JSON.stringify({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'OK' }] },
      }),
      30,
    );
    expect(finalLine?.events).toEqual([]);
    expect(finalLine?.finalAssistantText).toBe('OK');
  });

  it('translates result and usage records', () => {
    const res = parseCursorLine(
      JSON.stringify({
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'Done',
        usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 0 },
      }),
      40,
      'Auto',
    );
    expect(res?.events).toEqual([
      {
        kind: 'usage',
        usage: [
          {
            agent: 'acp',
            model: 'Auto',
            inputTokens: 100,
            outputTokens: 20,
            cacheReadTokens: 50,
            cacheCreationTokens: 0,
          },
        ],
        ts: 40,
      },
      { kind: 'result', ok: true, summary: 'Done', ts: 40 },
    ]);
  });
});
