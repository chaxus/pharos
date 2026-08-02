/**
 * Reads the agent's own session transcripts off the device.
 *
 * The Claude Agent SDK writes the same `~/.claude/projects/<slug>/<sessionId>.jsonl`
 * files that the `claude` CLI and the VS Code extension write — complete, untruncated,
 * with per-message token usage. A tether session is an ordinary session as far as those
 * files are concerned, which is what makes the remote experience identical to the local
 * one: there is one log, not a remote copy of one.
 *
 * So tether does not keep its own log. It indexes these, streams them out for export,
 * and adds up the `usage` blocks for the token report.
 *
 * Everything here is budgeted. A machine can accumulate thousands of transcripts, and a
 * single one can reach tens of megabytes; an unbounded scan would stall the CLI's event
 * loop and starve the live session it is hosting.
 */
import { createReadStream } from 'node:fs';
import { readdir, stat, open } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import { join, basename, resolve, sep } from 'node:path';
import type { TranscriptEntry, UsageRow, DeviceResponse } from '@alixex/tether-protocol';

/**
 * Where the agent keeps its transcripts. Resolved per call rather than at import: the
 * home directory is ambient state, and reading it once at module load bakes in whatever
 * it happened to be then.
 */
const projectsDir = (): string => join(homedir(), '.claude', 'projects');

/** Transcripts listed in one index response, newest first. */
const INDEX_LIMIT = 200;
/** Bytes per `log.read` chunk. Stays well inside the relay's 1 MiB frame after base64 and JSON. */
const CHUNK_BYTES = 256 * 1024;
/** Ceiling on a usage scan, so a machine with years of history still answers promptly. */
const USAGE_FILE_BUDGET = 2000;
/** A transcript bigger than this is sampled for its usage rather than read whole. */
const USAGE_BYTES_PER_FILE = 8 * 1024 * 1024;
/** Only read the head of a transcript when looking for its title and cwd. */
const HEADER_LINES = 40;

interface TranscriptLine {
  type?: string;
  cwd?: string;
  sessionId?: string;
  timestamp?: string;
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

/**
 * Guard against a crafted `path` reaching the filesystem: the browser only ever echoes back
 * a `path` this module handed out, but the browser is not the trust boundary — the shared
 * key is, and anyone holding it could send anything. Confine reads to the transcript tree.
 */
const insideProjects = (path: string): boolean => {
  const full = resolve(path);
  return full.startsWith(resolve(projectsDir()) + sep) && full.endsWith('.jsonl');
};

/** Read the first few lines of a transcript for the fields the list view shows. */
async function readHeader(path: string): Promise<{ cwd: string; title: string }> {
  const stream = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let cwd = '';
  let title = '';
  let seen = 0;
  try {
    for await (const line of lines) {
      if (++seen > HEADER_LINES) break;
      let row: TranscriptLine;
      try {
        row = JSON.parse(line) as TranscriptLine;
      } catch {
        continue;
      }
      if (!cwd && typeof row.cwd === 'string') cwd = row.cwd;
      if (!title && row.type === 'user') title = firstText(row.message?.content).slice(0, 100);
      if (cwd && title) break;
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  return { cwd, title };
}

/** A message's content is either a string or an array of blocks; pull out the first text. */
function firstText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  for (const block of content) {
    const b = block as { type?: string; text?: string };
    if (b.type === 'text' && b.text?.trim()) return b.text.trim();
  }
  return '';
}

/** Every transcript on the machine, newest first. */
async function listFiles(): Promise<{ path: string; bytes: number; modifiedAt: number }[]> {
  const root = projectsDir();
  let projects: string[];
  try {
    projects = await readdir(root);
  } catch {
    return []; // no transcripts yet, or no ~/.claude at all
  }
  const files: { path: string; bytes: number; modifiedAt: number }[] = [];
  for (const project of projects) {
    let names: string[];
    try {
      names = await readdir(join(root, project));
    } catch {
      continue;
    }
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      const path = join(root, project, name);
      try {
        const s = await stat(path);
        files.push({ path, bytes: s.size, modifiedAt: s.mtimeMs });
      } catch {
        /* vanished between readdir and stat */
      }
    }
  }
  files.sort((a, b) => b.modifiedAt - a.modifiedAt);
  return files;
}

/**
 * @param knownSessions sdk session ids tether started, so the list can mark which sessions
 * came from the phone and which were run locally.
 */
export async function logIndex(limit: number | undefined, knownSessions: Set<string>): Promise<DeviceResponse> {
  const files = (await listFiles()).slice(0, Math.min(limit ?? INDEX_LIMIT, INDEX_LIMIT));
  const entries: TranscriptEntry[] = [];
  for (const file of files) {
    const id = basename(file.path, '.jsonl');
    const { cwd, title } = await readHeader(file.path);
    entries.push({
      id,
      agent: 'claude',
      cwd,
      path: file.path,
      bytes: file.bytes,
      modifiedAt: Math.round(file.modifiedAt),
      title: title || '(no prompt)',
      viaTether: knownSessions.has(id),
    });
  }
  return { k: 'log.index', entries };
}

/** Stream one transcript out in byte ranges; `nextCursor` is null on the last chunk. */
export async function logRead(path: string, cursor = 0): Promise<DeviceResponse> {
  if (!insideProjects(path)) return { k: 'error', message: 'path outside the transcript directory' };
  let handle;
  try {
    handle = await open(path, 'r');
  } catch {
    return { k: 'error', message: 'transcript not found' };
  }
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, Math.min(cursor, size));
    const length = Math.min(CHUNK_BYTES, size - start);
    const buffer = Buffer.alloc(length);
    if (length > 0) await handle.read(buffer, 0, length, start);
    const end = start + length;
    return {
      k: 'log.read',
      // The file is JSONL, so it is UTF-8 text; base64 keeps a multi-byte character
      // that straddles a chunk boundary from being mangled into replacement characters.
      chunk: buffer.toString('base64'),
      nextCursor: end < size ? end : null,
      totalBytes: size,
    };
  } finally {
    await handle.close();
  }
}

const dayOf = (timestamp: string | undefined): string => {
  const date = timestamp ? new Date(timestamp) : new Date();
  if (Number.isNaN(date.getTime())) return 'unknown';
  // Local time on the device: "what did I spend today" means the device's today.
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/**
 * Add up token usage across every transcript on the machine.
 *
 * This deliberately covers sessions tether never touched — the ones run from the terminal
 * or the editor — because the question being answered is "what is this machine spending",
 * not "what did the phone spend".
 *
 * Tokens only: a transcript records `usage` per message but not a price, and inventing one
 * from a hard-coded rate card would go stale silently. Cost is reported separately, for
 * tether-hosted turns, where the SDK hands it to us directly.
 */
export async function usageStats(sinceDays = 30): Promise<DeviceResponse> {
  const cutoff = Date.now() - sinceDays * 86_400_000;
  const files = (await listFiles()).filter((f) => f.modifiedAt >= cutoff);
  const budgeted = files.slice(0, USAGE_FILE_BUDGET);

  const buckets = new Map<string, UsageRow & { sessionIds: Set<string> }>();
  let scannedSessions = 0;

  for (const file of budgeted) {
    if (file.bytes > USAGE_BYTES_PER_FILE) continue; // pathological transcript, skip rather than stall
    const sessionId = basename(file.path, '.jsonl');
    let contributed = false;
    const stream = createReadStream(file.path, { encoding: 'utf8' });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    try {
      for await (const line of lines) {
        if (!line.includes('"usage"')) continue; // cheap reject before the parse
        let row: TranscriptLine;
        try {
          row = JSON.parse(line) as TranscriptLine;
        } catch {
          continue;
        }
        const usage = row.message?.usage;
        const model = row.message?.model;
        if (!usage || !model) continue;

        const day = dayOf(row.timestamp);
        const key = `${day}|${model}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = {
            day,
            agent: 'claude',
            model,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheCreationTokens: 0,
            sessions: 0,
            sessionIds: new Set(),
          };
          buckets.set(key, bucket);
        }
        bucket.inputTokens += usage.input_tokens ?? 0;
        bucket.outputTokens += usage.output_tokens ?? 0;
        bucket.cacheReadTokens += usage.cache_read_input_tokens ?? 0;
        bucket.cacheCreationTokens += usage.cache_creation_input_tokens ?? 0;
        bucket.sessionIds.add(sessionId);
        contributed = true;
      }
    } catch {
      /* unreadable file: skip it rather than fail the whole report */
    } finally {
      lines.close();
      stream.destroy();
    }
    if (contributed) scannedSessions++;
  }

  const rows = [...buckets.values()]
    .map(({ sessionIds, ...row }) => ({ ...row, sessions: sessionIds.size }))
    .sort((a, b) => (a.day === b.day ? a.model.localeCompare(b.model) : b.day.localeCompare(a.day)));

  return { k: 'usage.stats', rows, scannedSessions, truncated: files.length > budgeted.length };
}
