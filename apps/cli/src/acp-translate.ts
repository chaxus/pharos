/**
 * ACP wire shapes → this project's vocabulary.
 *
 * Split out of acp.ts because this is the half with its own reason to change: everything
 * here reads `unknown` off the wire and is written against a *version* of the Agent Client
 * Protocol (0.25 today), while the host next door is written against a subprocess lifecycle
 * that does not move. When a harness starts sending a shape we do not recognise, this is the
 * file to open — and it is pure, so it can be tested without launching anything.
 *
 * Every function here is deliberately total: an unrecognised shape yields empty output rather
 * than throwing. A translation error must not be able to kill a live session.
 */
import { truncateWithMarker } from 'ranuts/utils';
import type { PlanEntry } from '@alixex/agents-protocol';

/** ACP content blocks are a union; only text survives the trip to a phone. */
export function contentText(content: unknown): string {
  if (!content || typeof content !== 'object') return '';
  const block = content as { type?: string; text?: string };
  return block.type === 'text' ? (block.text ?? '') : '';
}

const TOOL_OUTPUT_CAP = 4000;

export function toolOutput(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const text = content
    .map((entry) => {
      const item = entry as { type?: string; content?: unknown; text?: string };
      if (item.type === 'content') return contentText(item.content);
      if (typeof item.text === 'string') return item.text;
      return '';
    })
    .filter(Boolean)
    .join('\n');
  return truncateWithMarker(text, TOOL_OUTPUT_CAP, '\n…[output truncated]');
}

/** One line describing a tool call, for the approval card and the tool row. */
export function describeToolCall(call: unknown): string {
  if (!call || typeof call !== 'object') return '';
  const c = call as { title?: string; rawInput?: Record<string, unknown>; locations?: { path?: string }[] };
  const input = c.rawInput ?? {};
  if (typeof input.command === 'string') return input.command;
  if (typeof input.file_path === 'string') return input.file_path;
  const location = c.locations?.[0]?.path;
  if (location) return location;
  if (c.title) return c.title;
  const json = JSON.stringify(input);
  return json.length > 200 ? json.slice(0, 200) + '…' : json;
}

/** ACP plan entries carry `content`; the protocol here calls it a title. Unknown states park as pending. */
export function planEntries(entries: unknown): PlanEntry[] {
  if (!Array.isArray(entries)) return [];
  return entries.map((entry) => {
    const e = entry as { content?: string; title?: string; status?: string };
    const status = e.status === 'in_progress' || e.status === 'completed' ? e.status : 'pending';
    return { title: String(e.content ?? e.title ?? ''), status };
  });
}
