/**
 * Native Cursor CLI (`cursor-agent`) session host.
 *
 * Runs the official `cursor-agent -p --trust --output-format stream-json --stream-partial-output`
 * binary directly on this machine using its own local login — never extracts credentials and
 * never passes `--yolo` or `-f`. Persists Cursor's `session_id` so follow-up turns resume
 * cleanly via `--resume <session_id>`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HarnessCapabilities, HarnessSummary, SessionEvent } from '@alixex/agents-protocol';
import { spillLargeOutput } from './spill.ts';

export const CURSOR_HARNESS_NAME = 'cursor';

export const CURSOR_CAPABILITIES: HarnessCapabilities = {
  resume: true,
  approvals: false,
  toolActivity: true,
  usage: true,
  thinking: true,
  plan: false,
};

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Locate the official `cursor-agent` binary on PATH or `~/.local/bin`, or return null. */
export function findCursorBinary(envPath = process.env.PATH ?? '', home = homedir()): string | null {
  const candidates: string[] = [];
  for (const dir of envPath.split(':')) {
    if (dir) candidates.push(join(dir, 'cursor-agent'));
  }
  candidates.push(join(home, '.local', 'bin', 'cursor-agent'));
  for (const candidate of candidates) {
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

export function cursorHarnessSummary(binary: string | null): HarnessSummary[] {
  if (!binary) return [];
  return [{ name: CURSOR_HARNESS_NAME, label: 'Cursor', kind: 'acp', capabilities: CURSOR_CAPABILITIES }];
}

export function createCursorHost(
  binary: string | null,
  cwd: string,
  initialSessionId: string | undefined,
  emit: (event: SessionEvent) => void,
  onSessionId: (id: string) => void,
): CursorSessionHost | null {
  return binary ? new CursorSessionHost({ binary, cwd, initialSessionId, emit, onSessionId }) : null;
}

export interface ParsedCursorLine {
  sessionId?: string;
  model?: string;
  events: SessionEvent[];
  /** True when an assistant delta chunk was emitted on this turn. */
  isAssistantDelta?: boolean;
  /** Non-empty final assistant text (emitted only when no streaming deltas arrived). */
  finalAssistantText?: string;
}

/** Translate one NDJSON line from `cursor-agent --output-format stream-json` into SessionEvents. */
export function parseCursorLine(line: string, now = Date.now(), model = 'cursor'): ParsedCursorLine | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return null;
  }
  const type = typeof obj.type === 'string' ? obj.type : '';
  const sessionId = typeof obj.session_id === 'string' ? obj.session_id : undefined;

  if (type === 'system' && obj.subtype === 'init') {
    const detectedModel = typeof obj.model === 'string' ? obj.model : undefined;
    return { sessionId, model: detectedModel, events: [] };
  }

  if (type === 'thinking' && obj.subtype === 'delta' && typeof obj.text === 'string' && obj.text) {
    return { sessionId, events: [{ kind: 'thinking', text: obj.text, ts: now }] };
  }

  if (type === 'assistant') {
    const message = obj.message as { content?: { type?: string; text?: string }[] } | undefined;
    const text = (message?.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text!)
      .join('');
    if (!text) return { sessionId, events: [] };
    // Cursor emits streaming deltas with `timestamp_ms` followed by a final summary without it.
    if (typeof obj.timestamp_ms === 'number') {
      return { sessionId, isAssistantDelta: true, events: [{ kind: 'text', text, ts: now }] };
    }
    return { sessionId, finalAssistantText: text, events: [] };
  }

  if (type === 'tool_call') {
    const subtype = typeof obj.subtype === 'string' ? obj.subtype : '';
    const call = obj.tool_call as Record<string, { args?: Record<string, unknown> }> | undefined;
    const rawName = call ? (Object.keys(call)[0] ?? 'tool') : 'tool';
    const toolName = rawName.replace(/ToolCall$/, '').replace(/^./, (c) => c.toUpperCase());
    const args = call?.[rawName]?.args;
    const target =
      (typeof args?.path === 'string' && args.path) ||
      (typeof args?.command === 'string' && args.command) ||
      (typeof args?.pattern === 'string' && args.pattern) ||
      (typeof args?.query === 'string' && args.query) ||
      '';
    const summary = target ? target.slice(0, 120) : toolName;
    const id = typeof obj.call_id === 'string' ? obj.call_id : undefined;
    if (subtype === 'started') {
      return { sessionId, events: [{ kind: 'tool', id, tool: toolName, summary, ts: now }] };
    }
    if (subtype === 'completed') {
      const payload = call?.[rawName] as { result?: { success?: Record<string, unknown>; error?: string } } | undefined;
      const suc = payload?.result?.success;
      const errText = typeof payload?.result?.error === 'string' ? payload.result.error : '';
      const rawOut =
        errText ||
        (typeof suc?.diff === 'string' && suc.diff) ||
        (typeof suc?.stdout === 'string' && suc.stdout) ||
        (typeof suc?.output === 'string' && suc.output) ||
        (typeof suc?.content === 'string' && suc.content) ||
        summary;
      const output = spillLargeOutput(rawOut, toolName);
      return { sessionId, events: [{ kind: 'toolResult', id, ok: !errText, output, ts: now }] };
    }
    return { sessionId, events: [] };
  }

  if (type === 'result') {
    const events: SessionEvent[] = [];
    const usage = obj.usage as
      | {
          inputTokens?: number;
          outputTokens?: number;
          cacheReadTokens?: number;
          cacheWriteTokens?: number;
        }
      | undefined;
    if (usage) {
      events.push({
        kind: 'usage',
        usage: [
          {
            agent: 'acp',
            model,
            inputTokens: Number(usage.inputTokens ?? 0),
            outputTokens: Number(usage.outputTokens ?? 0),
            cacheReadTokens: Number(usage.cacheReadTokens ?? 0),
            cacheCreationTokens: Number(usage.cacheWriteTokens ?? 0),
          },
        ],
        ts: now,
      });
    }
    const ok = obj.is_error !== true && obj.subtype !== 'error';
    const summary = typeof obj.result === 'string' ? obj.result.slice(0, 200) : ok ? 'Done' : 'Error';
    events.push({ kind: 'result', ok, summary, ts: now });
    return { sessionId, events };
  }

  return { sessionId, events: [] };
}

export interface CursorHostOptions {
  binary: string;
  cwd: string;
  initialSessionId?: string;
  emit: (event: SessionEvent) => void;
  onSessionId?: (cursorSessionId: string) => void;
}

export class CursorSessionHost {
  private readonly opts: CursorHostOptions;
  private cursorSessionId: string | undefined;
  private model = 'cursor';
  private queue: string[] = [];
  private busy = false;
  private activeChild: ChildProcess | null = null;
  private stopped = false;

  constructor(opts: CursorHostOptions) {
    this.opts = opts;
    this.cursorSessionId = opts.initialSessionId;
  }

  enqueue(prompt: string): void {
    this.opts.emit({ kind: 'user', text: prompt, ts: Date.now() });
    this.queue.push(prompt);
    if (!this.busy) void this.drain();
  }

  decide(): void {
    /* cursor-agent -p headless mode does not expose interactive approval callbacks */
  }

  answerChoice(): void {
    /* not applicable */
  }

  ignoreChoice(): void {
    /* not applicable */
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.queue.length = 0;
    if (this.activeChild) {
      this.activeChild.kill('SIGTERM');
    }
  }

  async dispose(): Promise<void> {
    await this.stop();
  }

  private async drain(): Promise<void> {
    this.busy = true;
    while (this.queue.length > 0) {
      const prompt = this.queue.shift()!;
      this.stopped = false;
      await this.runTurn(prompt);
    }
    this.busy = false;
  }

  private runTurn(prompt: string): Promise<void> {
    return new Promise((resolve) => {
      this.opts.emit({ kind: 'status', status: 'running', ts: Date.now() });
      const args = ['-p', '--trust', '--output-format', 'stream-json', '--stream-partial-output'];
      if (this.cursorSessionId) args.push('--resume', this.cursorSessionId);
      args.push(prompt);

      const child = spawn(this.opts.binary, args, {
        cwd: this.opts.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.activeChild = child;

      let buf = '';
      let stderrText = '';
      let sawDelta = false;
      let emittedResult = false;

      child.stdout.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        let nl = buf.indexOf('\n');
        while (nl !== -1) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          const parsed = parseCursorLine(line, Date.now(), this.model);
          if (parsed) {
            if (parsed.sessionId && parsed.sessionId !== this.cursorSessionId) {
              this.cursorSessionId = parsed.sessionId;
              this.opts.onSessionId?.(parsed.sessionId);
            }
            if (parsed.model) this.model = parsed.model;
            if (parsed.isAssistantDelta) sawDelta = true;
            if (parsed.finalAssistantText && !sawDelta) {
              this.opts.emit({ kind: 'text', text: parsed.finalAssistantText, ts: Date.now() });
            }
            for (const ev of parsed.events) {
              if (ev.kind === 'result') emittedResult = true;
              this.opts.emit(ev);
            }
          }
          nl = buf.indexOf('\n');
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrText.length < 2000) stderrText += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        this.activeChild = null;
        this.opts.emit({ kind: 'result', ok: false, summary: err.message, ts: Date.now() });
        this.opts.emit({ kind: 'status', status: 'error', detail: err.message, ts: Date.now() });
        resolve();
      });

      child.on('close', (code) => {
        this.activeChild = null;
        if (code !== 0 && stderrText.trim()) {
          console.warn(`[cursor] exited ${code}: ${stderrText.trim().slice(0, 300)}`);
        }
        if (this.stopped) {
          this.opts.emit({ kind: 'status', status: 'interrupted', ts: Date.now() });
          resolve();
          return;
        }
        if (!emittedResult) {
          const ok = code === 0;
          const detail = stderrText.trim() || (ok ? 'Done' : `cursor-agent exited with code ${code}`);
          this.opts.emit({ kind: 'result', ok, summary: detail, ts: Date.now() });
          this.opts.emit({ kind: 'status', status: ok ? 'done' : 'error', detail, ts: Date.now() });
        } else {
          this.opts.emit({ kind: 'status', status: code === 0 ? 'done' : 'error', ts: Date.now() });
        }
        resolve();
      });
    });
  }
}
