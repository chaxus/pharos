/**
 * Group a flat SessionEvent stream into deepseek-harness-style render blocks:
 *   - `user`: right-aligned user prompt bubble
 *   - `process`: consecutive thinking + tool calls folded into one collapsible group
 *     (auto-expanded while active, auto-collapsed once answered; each tool step can expand output)
 *   - `assistant`: full-width streaming Markdown reply
 *   - `changes`: changed files summary card for a turn (with optional unified diff preview)
 *   - `metrics`: subtle per-turn duration + token + cache hit footer
 *   - `notice`: error / interruption callout
 */
import { formatTokens, type SessionEvent } from './control';
import { maskSecrets } from './secret-mask';

export interface ProcessStep {
  id: string;
  kind: 'thinking' | 'tool';
  label: string;
  detail?: string;
  output?: string;
  maskedOutput?: string;
  maskedCount?: number;
  patch?: string;
  state: 'running' | 'ok' | 'error';
}

export interface ChangedFile {
  path: string;
  action: string;
  patch?: string;
  output?: string;
}

export interface TurnMetrics {
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheHitPct: number | null;
}

export type ChatBlock =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'process'; id: string; steps: ProcessStep[]; active: boolean }
  | { kind: 'assistant'; id: string; markdown: string }
  | { kind: 'changes'; id: string; files: ChangedFile[] }
  | { kind: 'metrics'; id: string; metrics: TurnMetrics }
  | { kind: 'notice'; id: string; text: string; isError: boolean };

const EDIT_TOOL_RE = /^(edit|write|multiedit|strreplace|applypatch|notebookedit|patch|createfile)/i;

function looksLikeUnifiedDiff(text: string): boolean {
  return text.includes('@@ ') && (text.includes('\n+') || text.includes('\n-') || text.startsWith('--- '));
}

/** Fold SessionEvents into structured ChatBlocks for SessionView. */
export function buildChatBlocks(events: readonly SessionEvent[], sessionRunning: boolean): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  let processSeq = 0;
  let turnStartTs: number | null = null;
  let turnFiles: ChangedFile[] = [];

  const flushChanges = (idx: number) => {
    if (turnFiles.length === 0) return;
    blocks.push({ kind: 'changes', id: `chg-${idx}`, files: turnFiles });
    turnFiles = [];
  };

  const currentProcess = (): Extract<ChatBlock, { kind: 'process' }> => {
    const last = blocks[blocks.length - 1];
    if (last?.kind === 'process') return last;
    const created: Extract<ChatBlock, { kind: 'process' }> = {
      kind: 'process',
      id: `proc-${processSeq++}`,
      steps: [],
      active: false,
    };
    blocks.push(created);
    return created;
  };

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (ev.kind === 'user') {
      flushChanges(i);
      turnStartTs = ev.ts;
      blocks.push({ kind: 'user', id: `u-${i}`, text: ev.text });
      continue;
    }
    if (ev.kind === 'text') {
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'assistant') {
        last.markdown += ev.text;
      } else {
        blocks.push({ kind: 'assistant', id: `a-${i}`, markdown: ev.text });
      }
      continue;
    }
    if (ev.kind === 'thinking') {
      const proc = currentProcess();
      const prevStep = proc.steps[proc.steps.length - 1];
      if (prevStep?.kind === 'thinking') {
        prevStep.detail = (prevStep.detail ?? '') + ev.text;
      } else {
        proc.steps.push({ id: `th-${i}`, kind: 'thinking', label: 'Thinking', detail: ev.text, state: 'ok' });
      }
      continue;
    }
    if (ev.kind === 'tool') {
      const proc = currentProcess();
      const detail = ev.summary && ev.summary !== ev.tool ? ev.summary : undefined;
      proc.steps.push({
        id: ev.id ?? `tl-${i}`,
        kind: 'tool',
        label: ev.tool,
        detail,
        state: 'running',
      });
      if (EDIT_TOOL_RE.test(ev.tool) && detail) {
        const existing = turnFiles.find((f) => f.path === detail);
        if (!existing) turnFiles.push({ path: detail, action: ev.tool });
      }
      continue;
    }
    if (ev.kind === 'toolResult') {
      const proc = currentProcess();
      const target =
        (ev.id ? proc.steps.find((s) => s.kind === 'tool' && s.id === ev.id) : undefined) ??
        proc.steps.toReversed().find((s) => s.kind === 'tool' && s.state === 'running');
      if (target) {
        target.state = ev.ok ? 'ok' : 'error';
        const trimmed = ev.output.trim();
        if (trimmed) {
          if (looksLikeUnifiedDiff(trimmed)) {
            target.patch = trimmed.slice(0, 8000);
          } else {
            const raw = trimmed.slice(0, 4000);
            const masked = maskSecrets(raw);
            target.output = raw;
            target.maskedOutput = masked.text;
            target.maskedCount = masked.maskedCount;
          }
        }
        if (target.detail) {
          const cf = turnFiles.find((f) => f.path === target.detail);
          if (cf) {
            if (target.patch) cf.patch = target.patch;
            else if (target.output) cf.output = target.output;
          }
        }
      }
      continue;
    }
    if (ev.kind === 'usage') {
      flushChanges(i);
      let inputTokens = 0;
      let outputTokens = 0;
      let cacheReadTokens = 0;
      let cacheWriteTokens = 0;
      for (const r of ev.usage) {
        inputTokens += r.inputTokens;
        outputTokens += r.outputTokens;
        cacheReadTokens += r.cacheReadTokens;
        cacheWriteTokens += r.cacheCreationTokens;
      }
      const billed = inputTokens + cacheReadTokens + cacheWriteTokens;
      const cacheHitPct = billed > 0 && cacheReadTokens > 0 ? Math.round((cacheReadTokens / billed) * 100) : null;
      const durationMs = turnStartTs !== null && ev.ts >= turnStartTs ? ev.ts - turnStartTs : 0;
      if (inputTokens > 0 || outputTokens > 0) {
        blocks.push({
          kind: 'metrics',
          id: `met-${i}`,
          metrics: { durationMs, inputTokens, outputTokens, cacheReadTokens, cacheHitPct },
        });
      }
      continue;
    }
    if (ev.kind === 'result' && !ev.ok) {
      flushChanges(i);
      blocks.push({ kind: 'notice', id: `err-${i}`, text: ev.summary || 'Turn failed', isError: true });
      continue;
    }
    if (ev.kind === 'status' && (ev.status === 'error' || ev.status === 'interrupted')) {
      flushChanges(i);
      blocks.push({
        kind: 'notice',
        id: `st-${i}`,
        text: ev.detail || (ev.status === 'interrupted' ? 'Stopped' : 'Error'),
        isError: ev.status === 'error',
      });
    }
  }

  if (!sessionRunning) flushChanges(events.length);

  const tail = blocks[blocks.length - 1];
  if (sessionRunning && tail?.kind === 'process') {
    tail.active = true;
    const lastStep = tail.steps[tail.steps.length - 1];
    if (lastStep?.kind === 'thinking') lastStep.state = 'running';
  } else {
    for (const block of blocks) {
      if (block.kind !== 'process') continue;
      for (const step of block.steps) {
        if (step.state === 'running') step.state = 'ok';
      }
    }
  }

  return blocks;
}

/** Short one-line summary for a process group header (e.g. "Thought · 2 tools"). */
export function summarizeProcess(steps: readonly ProcessStep[], active: boolean, zh: boolean): string {
  let thinkCount = 0;
  let toolCount = 0;
  for (const s of steps) {
    if (s.kind === 'thinking') thinkCount++;
    else toolCount++;
  }
  const parts: string[] = [];
  if (thinkCount > 0) parts.push(zh ? (active ? '思考中' : '已思考') : active ? 'Thinking' : 'Thought');
  if (toolCount > 0) {
    parts.push(zh ? `${toolCount} 次工具调用` : `${toolCount} tool${toolCount > 1 ? 's' : ''}`);
  }
  if (parts.length === 0) return zh ? (active ? '思考中…' : '过程') : active ? 'Working…' : 'Process';
  return parts.join(' · ');
}

/** Extract the latest task plan entries emitted in this session, if any. */
export function latestPlanIn(events: readonly SessionEvent[]): { title: string; status: string }[] {
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev?.kind === 'plan') return ev.entries;
  }
  return [];
}

/** Compact one-line footer for per-turn metrics (duration + tokens + cache hit). */
export function formatTurnMetrics(m: TurnMetrics): string {
  const parts: string[] = [];
  if (m.durationMs >= 100) parts.push(`${(m.durationMs / 1000).toFixed(1)}s`);
  parts.push(`in ${formatTokens(m.inputTokens)}`);
  parts.push(`out ${formatTokens(m.outputTokens)}`);
  if (m.cacheHitPct !== null) parts.push(`cache ${m.cacheHitPct}%`);
  return parts.join(' · ');
}
