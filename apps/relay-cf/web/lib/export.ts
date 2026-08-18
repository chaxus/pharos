/**
 * Turning a session into a file you can keep.
 *
 * Two formats, because they answer different questions. The raw `.jsonl` is exactly what
 * the agent wrote — every field, replayable, and the one to keep if the export might ever
 * be fed back into tooling. The Markdown is for reading: prompts, replies, and which tools
 * ran, with the machinery left out.
 *
 * Both are built from the device's transcript rather than the relay's copy of the feed,
 * so an export is complete even where the board's history was trimmed.
 */
import { csvEscape, fenceCode, formatDate, saveFileToDisk, slugify } from 'ranuts/utils';

/** The subset of a transcript line this module renders. */
interface TranscriptLine {
  type?: string;
  timestamp?: string;
  cwd?: string;
  message?: {
    role?: string;
    model?: string;
    content?: unknown;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
    };
  };
}

interface Block {
  type?: string;
  text?: string;
  name?: string;
  input?: unknown;
  content?: unknown;
  is_error?: boolean;
}

const asBlocks = (content: unknown): Block[] => {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? (content as Block[]) : [];
};

/** A tool call in one line: the command, the path, whatever identifies it. */
const toolLine = (block: Block): string => {
  const input = (block.input ?? {}) as Record<string, unknown>;
  for (const key of ['command', 'file_path', 'pattern', 'url']) {
    if (typeof input[key] === 'string') return input[key];
  }
  const json = JSON.stringify(input);
  return json.length > 160 ? json.slice(0, 160) + '…' : json;
};

/** Fenced code block, with a fence long enough to survive backticks in the content. */
export interface TranscriptSummary {
  markdown: string;
  /** Totals across the session, for the export dialog to show before downloading. */
  totals: { inputTokens: number; outputTokens: number; cacheReadTokens: number; messages: number };
}

/**
 * Render a raw transcript as Markdown.
 *
 * Unparseable lines are skipped rather than aborting: a transcript being written to right
 * now can end mid-line, and half a session is a far better export than an error.
 */
export function transcriptToMarkdown(raw: string, title: string): TranscriptSummary {
  const totals = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, messages: 0 };
  const out: string[] = [];
  let cwd = '';
  let firstStamp = '';

  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    let row: TranscriptLine;
    try {
      row = JSON.parse(line) as TranscriptLine;
    } catch {
      continue;
    }
    if (!cwd && row.cwd) cwd = row.cwd;
    if (!firstStamp && row.timestamp) firstStamp = row.timestamp;

    const usage = row.message?.usage;
    if (usage) {
      totals.inputTokens += usage.input_tokens ?? 0;
      totals.outputTokens += usage.output_tokens ?? 0;
      totals.cacheReadTokens += usage.cache_read_input_tokens ?? 0;
    }

    const stamp = row.timestamp ? formatDate(row.timestamp, 'HH:mm:ss') : '';
    if (row.type === 'user') {
      const blocks = asBlocks(row.message?.content);
      const text = blocks
        .filter((b) => b.type === 'text')
        .map((b) => b.text ?? '')
        .join('\n')
        .trim();
      // A "user" line with only tool_result blocks is the harness reporting back, not a person.
      if (!text) continue;
      totals.messages++;
      out.push(`## 🧑 ${stamp}\n\n${text}\n`);
    } else if (row.type === 'assistant') {
      const parts: string[] = [];
      for (const block of asBlocks(row.message?.content)) {
        if (block.type === 'text' && block.text?.trim()) parts.push(block.text.trim());
        // Fenced, not inline: a Bash command can contain backticks and newlines, either of
        // which would break out of inline formatting and garble the rest of the document.
        else if (block.type === 'tool_use' && block.name)
          parts.push(`**🔧 ${block.name}**\n\n${fenceCode(toolLine(block))}`);
      }
      if (!parts.length) continue;
      totals.messages++;
      const model = row.message?.model ? ` · ${row.message.model}` : '';
      out.push(`## 🤖 ${stamp}${model}\n\n${parts.join('\n\n')}\n`);
    }
  }

  const header = [
    `# ${title || '(session)'}`,
    '',
    cwd ? `- Directory: \`${cwd}\`` : '',
    firstStamp ? `- Started: ${formatDate(firstStamp)}` : '',
    `- Messages: ${totals.messages}`,
    `- Tokens: ${totals.inputTokens.toLocaleString()} in · ${totals.outputTokens.toLocaleString()} out · ${totals.cacheReadTokens.toLocaleString()} cache read`,
    '',
    '---',
    '',
  ]
    .filter((l) => l !== '')
    .join('\n');

  return { markdown: `${header}\n${out.join('\n')}`, totals };
}

/** Token report as CSV, for dropping into a spreadsheet. */
export function usageToCsv(rows: Array<Record<string, string | number>>): string {
  // Destructured rather than `rows[0]` after a length check: under
  // noUncheckedIndexedAccess an index read is still `T | undefined`, and the
  // check does not narrow it. This form does, and keeps the empty-input guard.
  const [first] = rows;
  if (!first) return '';
  const columns = Object.keys(first);
  // csvEscape also defuses a leading =/+/-/@, which a spreadsheet would run as a formula.
  // Model names come from a provider, so they are not ours to vouch for.
  return [columns.join(','), ...rows.map((row) => columns.map((c) => csvEscape(row[c] ?? '')).join(','))].join('\n');
}

/**
 * Hand text to the browser as a file.
 *
 * Wraps ranuts' `saveFileToDisk`, which offers a real save-location picker where the browser
 * supports one and there is still a live user gesture, and falls back to an anchor download
 * otherwise. The transcript exports await a multi-round-trip device read first, so their
 * gesture has expired by the time this runs and they always take the fallback — which is what
 * they did before this existed. The CSV export is synchronous and gets the picker.
 */
export function download(filename: string, content: string, mime: string): Promise<boolean> {
  return saveFileToDisk(new Blob([content], { type: `${mime};charset=utf-8` }), filename, { mimeType: mime });
}

/** `agents-2026-08-02-my-session.md` — sortable, and safe on every filesystem. */
export function exportFilename(title: string, extension: string): string {
  // slugify trims again after cutting, so a title clipped mid-separator cannot leave
  // `agents-2026-08-18-my-report-.md`.
  const slug = slugify(title, 40) || 'session';
  return `agents-${formatDate(Date.now(), 'YYYY-MM-DD')}-${slug}.${extension}`;
}
