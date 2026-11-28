/**
 * Opt-in shadow judge via a one-shot Agent SDK `query()`.
 *
 * No tools, no permissionMode / allowedTools / settingSources — same remote=local
 * rule as SessionHost. Failures return null so the caller can fall through to heuristic.
 */
import { query } from '@anthropic-ai/claude-agent-sdk';
import { withTimeoutFallback } from 'ranuts/utils';

const JUDGE_SYSTEM =
  'You are a shadow judge for fleet decision cards. Read the prompt and reply with one line: ' +
  'VERDICT decided|abstain ANSWER <option> REASON <short>. No tools. No preamble.';

/**
 * Run one judge pass. `cwd` should be the fleet home so project context stays local.
 * Soft-times out and returns null on any failure.
 */
export async function invokeJudgeSdk(prompt: string, cwd: string, timeoutMs = 45_000): Promise<string | null> {
  const run = async (): Promise<string | null> => {
    try {
      const q = query({
        prompt,
        options: {
          cwd,
          systemPrompt: JUDGE_SYSTEM,
          // Deliberately absent: permissionMode, allowedTools, settingSources.
          canUseTool: async () => ({
            behavior: 'deny' as const,
            message: 'judge has no tools',
          }),
        },
      });
      let text = '';
      for await (const msg of q) {
        if (msg.type === 'assistant') {
          for (const block of msg.message?.content ?? []) {
            if (block.type === 'text' && block.text) text += block.text;
          }
        } else if (msg.type === 'result' && 'result' in msg && typeof msg.result === 'string' && msg.result.trim()) {
          text = text || msg.result;
        }
      }
      const out = text.trim();
      return out || null;
    } catch {
      return null;
    }
  };

  return withTimeoutFallback(run(), timeoutMs, null);
}
