/**
 * Proposed tasks + proposal batches (P-xxxx) + shadow-judge stubs.
 * Pure-ish I/O over the fleet workbench; batching math lives in @alixex/agents-fleet.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildProposalBatch,
  learnFromOwnerAnswer,
  shouldRebuildBatch,
  type FleetConfig,
  type ProposedTask,
} from '@alixex/agents-fleet';
import { FLEET_HOME } from './home.ts';

function padId(n: number, prefix: string): string {
  return `${prefix}-${String(n).padStart(4, '0')}`;
}

function nextId(dir: string, prefix: string): string {
  mkdirSync(dir, { recursive: true });
  let max = 0;
  for (const name of readdirSync(dir)) {
    const m = name.match(new RegExp(`^${prefix}-(\\d+)`, 'i'));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return padId(max + 1, prefix);
}

function journal(home: string, line: string): void {
  mkdirSync(join(home, 'journal'), { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  appendFileSync(join(home, 'journal', `${day}.md`), `- ${new Date().toISOString()} ${line}\n`);
}

function meta(text: string, key: string): string | undefined {
  const m = text.match(new RegExp(`^-\\s*${key}:\\s*(.+)$`, 'mi'));
  return m?.[1]?.trim();
}

/** Tasks waiting for a proposals-batch approval (`status: proposed`). */
export function listProposedTasks(home = FLEET_HOME): ProposedTask[] {
  const dir = join(home, 'tasks');
  if (!existsSync(dir)) return [];
  const out: ProposedTask[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    if ((meta(text, 'status') ?? '').toLowerCase() !== 'proposed') continue;
    const id = name.replace(/\.md$/, '');
    const title = text.match(/^#\s+[^\n·]+·\s*(.+)$/m)?.[1]?.trim() || id;
    out.push({
      id,
      title,
      agent: meta(text, 'agent') ?? 'dispatcher',
      source: meta(text, 'source') ?? 'routine',
      created: meta(text, 'created') ?? new Date(0).toISOString(),
    });
  }
  return out.toSorted((a, b) => a.created.localeCompare(b.created));
}

/** Record a self-generated task that must wait for the owner under onboarding. */
export function proposeTask(
  input: { title: string; agent: string; source: string; body?: string },
  home = FLEET_HOME,
): { id: string; path: string } {
  const dir = join(home, 'tasks');
  const id = nextId(dir, 'T');
  const path = join(dir, `${id}.md`);
  const text = [
    `# ${id} · ${input.title.trim()}`,
    '',
    `- status: proposed`,
    `- source: ${input.source}`,
    `- agent: ${input.agent}`,
    `- created: ${new Date().toISOString()}`,
    '',
    (input.body ?? input.title).trim(),
    '',
  ].join('\n');
  writeFileSync(path, text);
  journal(home, `proposed ${id} — ${input.title.trim()} (${input.source})`);
  return { id, path };
}

function writeOpenDecision(home: string, id: string, body: string): void {
  const dir = join(home, 'decisions', 'open');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${id}.md`), body);
}

function readOpenDecision(home: string, id: string): string | null {
  const path = join(home, 'decisions', 'open', `${id}.md`);
  if (!existsSync(path)) return null;
  return readFileSync(path, 'utf8');
}

function listOpenProposalIds(home: string): string[] {
  const dir = join(home, 'decisions', 'open');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => /^P-\d+\.md$/i.test(n))
    .map((n) => n.replace(/\.md$/i, ''));
}

function parseItems(text: string): string[] {
  const raw = meta(text, 'items');
  if (!raw) return [];
  return raw
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Build or rebuild a P-xxxx card from proposed tasks.
 * Returns the batch id when a card was written/kept, or null when nothing to do.
 */
export function syncProposalBatches(
  cfg: FleetConfig,
  home = FLEET_HOME,
  nowMs = Date.now(),
): { action: 'keep' | 'create' | 'rebuild' | 'close-empty' | 'none'; id?: string } {
  const proposed = listProposedTasks(home);
  const proposedIds = proposed.map((t) => t.id);
  const openPs = listOpenProposalIds(home);

  for (const id of openPs) {
    const text = readOpenDecision(home, id);
    if (!text) continue;
    const listed = parseItems(text);
    const notified = meta(text, 'notified') ?? meta(text, 'created') ?? new Date(0).toISOString();
    const verdict = shouldRebuildBatch(cfg, listed, proposedIds, notified, nowMs);
    if (verdict === 'keep') return { action: 'keep', id };
    if (verdict === 'close-empty') {
      unlinkSync(join(home, 'decisions', 'open', `${id}.md`));
      journal(home, `closed empty ${id}`);
      return { action: 'close-empty', id };
    }
    // rebuild — fall through with this id reused
    const batch = buildProposalBatch(cfg, id, proposed, nowMs);
    if (!batch) return { action: 'keep', id };
    writeOpenDecision(
      home,
      id,
      [
        `# ${id} · proposals`,
        '',
        `- kind: proposals`,
        `- created: ${meta(text, 'created') ?? new Date(nowMs).toISOString()}`,
        `- notified: ${new Date(nowMs).toISOString()}`,
        `- items: ${batch.itemIds.join(', ')}`,
        `- recommendation: all`,
        `- options: ${batch.options.join(' | ')}`,
        '',
        batch.question,
        '',
        ...batch.lines.map((l) => `- ${l}`),
        '',
        batch.notifyText,
        '',
      ].join('\n'),
    );
    journal(home, `rebuilt ${id} (${batch.itemIds.length} items)`);
    return { action: 'rebuild', id };
  }

  // Probe with a throwaway id first so we do not burn P-numbers while waiting
  // for the batch window (age / count) to open.
  if (!buildProposalBatch(cfg, 'P-probe', proposed, nowMs)) return { action: 'none' };
  const next = nextId(join(home, 'decisions', 'open'), 'P');
  const batch = buildProposalBatch(cfg, next, proposed, nowMs);
  if (!batch) return { action: 'none' };
  writeOpenDecision(
    home,
    batch.id,
    [
      `# ${batch.id} · proposals`,
      '',
      `- kind: proposals`,
      `- created: ${new Date(nowMs).toISOString()}`,
      `- notified: ${new Date(nowMs).toISOString()}`,
      `- items: ${batch.itemIds.join(', ')}`,
      `- recommendation: all`,
      `- options: ${batch.options.join(' | ')}`,
      '',
      batch.question,
      '',
      ...batch.lines.map((l) => `- ${l}`),
      '',
      batch.notifyText,
      '',
    ].join('\n'),
  );
  journal(home, `opened ${batch.id} (${batch.itemIds.length} items)`);
  return { action: 'create', id: batch.id };
}

/**
 * Shadow judge without an LLM: record that we would follow the recommendation
 * (or hold when none). Real scoring happens when the owner answers.
 */
export function applyShadowJudge(home = FLEET_HOME): string[] {
  const dir = join(home, 'decisions', 'open');
  if (!existsSync(dir)) return [];
  const touched: string[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    const path = join(dir, name);
    let text = readFileSync(path, 'utf8');
    if (meta(text, 'shadowVerdict')) continue;
    const recommendation = meta(text, 'recommendation');
    const verdict = recommendation ? 'decided' : 'hold';
    const answer = recommendation ?? 'hold';
    text = text.replace(/(- created:[^\n]*\n)/i, `$1- shadowVerdict: ${verdict}\n- shadowAnswer: ${answer}\n`);
    if (!/- shadowVerdict:/i.test(text)) {
      text = `${text.trimEnd()}\n\n- shadowVerdict: ${verdict}\n- shadowAnswer: ${answer}\n`;
    }
    writeFileSync(path, text);
    touched.push(name.replace(/\.md$/, ''));
  }
  return touched;
}

/** Mark proposed tasks approved (open) or rejected after a P-xxxx answer. */
export function applyProposalResolution(
  itemIds: string[],
  approved: string[],
  rejected: string[],
  home = FLEET_HOME,
): void {
  const approve = new Set(approved);
  const reject = new Set(rejected);
  for (const id of itemIds) {
    const path = join(home, 'tasks', `${id}.md`);
    if (!existsSync(path)) continue;
    let text = readFileSync(path, 'utf8');
    if (approve.has(id)) {
      text = text.replace(/^- status:\s*\S+/im, '- status: open');
      writeFileSync(path, text);
    } else if (reject.has(id)) {
      text = text.replace(/^- status:\s*\S+/im, '- status: rejected');
      writeFileSync(path, text);
    }
  }
}

export type SpoolEntry = {
  ref: string;
  answer: string;
  choiceId?: string;
  sessionId?: string;
  writtenAt: string;
};

/** Queue a decide for the running daemon when the CLI process is not hosting the session. */
export function writeDecisionSpool(entry: SpoolEntry, home = FLEET_HOME): string {
  const dir = join(home, 'decisions', 'spool');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${entry.ref}-${Date.now()}.json`);
  writeFileSync(path, JSON.stringify(entry, null, 2) + '\n');
  return path;
}

export function drainDecisionSpool(
  apply: (entry: SpoolEntry) => boolean,
  home = FLEET_HOME,
): { applied: number; left: number } {
  const dir = join(home, 'decisions', 'spool');
  if (!existsSync(dir)) return { applied: 0, left: 0 };
  let applied = 0;
  let left = 0;
  for (const name of readdirSync(dir).toSorted()) {
    if (!name.endsWith('.json')) continue;
    const path = join(dir, name);
    try {
      const entry = JSON.parse(readFileSync(path, 'utf8')) as SpoolEntry;
      if (apply(entry)) {
        unlinkSync(path);
        applied++;
      } else {
        left++;
      }
    } catch {
      left++;
    }
  }
  return { applied, left };
}

/** Close an open decision and optionally score the shadow judge. */
export function closeOpenDecision(
  id: string,
  answer: string,
  home = FLEET_HOME,
): { path: string; lessonLine?: string } {
  const openPath = join(home, 'decisions', 'open', `${id}.md`);
  const closedDir = join(home, 'decisions', 'closed');
  mkdirSync(closedDir, { recursive: true });
  const prior = existsSync(openPath) ? readFileSync(openPath, 'utf8') : '';
  if (existsSync(openPath)) unlinkSync(openPath);
  const today = new Date().toISOString().slice(0, 10);
  const score = prior
    ? learnFromOwnerAnswer({
        id,
        question:
          prior
            .match(/^#.*\n([\s\S]*?)$/m)?.[1]
            ?.trim()
            .slice(0, 200) ?? id,
        recommendation: meta(prior, 'recommendation'),
        shadowVerdict: meta(prior, 'shadowVerdict'),
        shadowAnswer: meta(prior, 'shadowAnswer'),
        kind: meta(prior, 'kind'),
        answer,
        today,
        agent: meta(prior, 'agent'),
      })
    : {};
  if (score.lessonLine) {
    const lessons = join(home, 'memory', 'lessons.md');
    mkdirSync(join(home, 'memory'), { recursive: true });
    appendFileSync(lessons, `${score.lessonLine}\n`);
  }
  const path = join(closedDir, `${id}.md`);
  const agent = prior ? meta(prior, 'agent') : undefined;
  writeFileSync(
    path,
    [
      `# ${id}`,
      '',
      `- answer: ${answer}`,
      `- closed: ${new Date().toISOString()}`,
      `- answeredBy: owner`,
      agent ? `- agent: ${agent}` : null,
      score.shadowAgree ? `- shadowAgree: ${score.shadowAgree}` : null,
      '',
      prior.trim() ? prior.trim() : '_Recorded from decide._',
      '',
    ]
      .filter((l) => l !== null)
      .join('\n'),
  );
  journal(home, `decided ${id} → ${answer}`);
  return { path, ...(score.lessonLine ? { lessonLine: score.lessonLine } : {}) };
}

export { meta as decisionMeta };
