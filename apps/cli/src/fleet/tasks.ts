/**
 * Local fleet task + decision files — the offline half of noop's add / decide.
 * Live sessions still go through the relay; these files are the workbench the
 * dispatcher and journal read. `decide` also resolves P-xxxx batches and spools
 * wire answers for the running daemon.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { graduationAccepted, isGuest, resolveProposalAnswer, type AutonomyLevel } from '@alixex/agents-fleet';
import { FLEET_HOME, loadFleetConfig, saveFleetConfig } from './home.ts';
import { applyProposalResolution, closeOpenDecision, writeDecisionSpool } from './proposals.ts';
import { wireRefsForDecision } from './mirror-choice.ts';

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

export type AddTaskResult = { id: string; path: string };

/** Owner-created task — never waits on autonomy approval. */
export function addTask(title: string, home = FLEET_HOME, body = ''): AddTaskResult {
  const trimmed = title.trim();
  if (!trimmed) throw new Error('task title required');
  const dir = join(home, 'tasks');
  const id = nextId(dir, 'T');
  const path = join(dir, `${id}.md`);
  const text = [
    `# ${id} · ${trimmed}`,
    '',
    `- status: open`,
    `- source: owner`,
    `- created: ${new Date().toISOString()}`,
    '',
    body.trim() || trimmed,
    '',
  ].join('\n');
  writeFileSync(path, text);
  journal(home, `owner added ${id} — ${trimmed}`);
  return { id, path };
}

export type DecideResult = {
  ref: string;
  answer: string;
  path: string;
  /** Present when the open card was tied to a live session choice. */
  wire?: { choiceId: string; sessionId: string };
  /** Spool path when the daemon must apply the wire answer later. */
  spool?: string;
  approved?: string[];
  rejected?: string[];
  /** Set when a graduation card was accepted and config.json updated. */
  graduatedTo?: AutonomyLevel;
};

/**
 * Record an owner decision locally (D-xxxx / P-xxxx / free ref).
 * P-xxxx also flips proposed tasks to open/rejected; D-xxxx with choiceId
 * spools a wire answer for the running `agents run` process.
 */
export function decideLocal(ref: string, answer: string, home = FLEET_HOME): DecideResult {
  const id = ref.trim();
  const ans = answer.trim();
  if (!id || !ans) throw new Error('usage: agents decide <ref> <answer>');

  const wireMeta = wireRefsForDecision(id, home);
  let approved: string[] | undefined;
  let rejected: string[] | undefined;
  if (wireMeta.kind === 'proposals' && wireMeta.items?.length) {
    const resolution = resolveProposalAnswer(wireMeta.items, ans);
    applyProposalResolution(wireMeta.items, resolution.approved, resolution.rejected, home);
    approved = resolution.approved;
    rejected = resolution.rejected;
  }

  const openPath = join(home, 'decisions', 'open', `${id}.md`);
  let path: string;
  if (existsSync(openPath) || /^[DLP]-/i.test(id)) {
    // Wire refs were captured above — closing removes the open file.
    path = closeOpenDecision(id, ans, home).path;
  } else {
    const closedDir = join(home, 'decisions', 'closed');
    mkdirSync(closedDir, { recursive: true });
    path = join(closedDir, `${id}.md`);
    writeFileSync(
      path,
      [
        `# ${id}`,
        '',
        `- answer: ${ans}`,
        `- closed: ${new Date().toISOString()}`,
        '',
        '_Recorded from `agents decide`._',
        '',
      ].join('\n'),
    );
    journal(home, `decided ${id} → ${ans}`);
  }

  const result: DecideResult = { ref: id, answer: ans, path, approved, rejected };
  if (wireMeta.kind === 'graduation' && wireMeta.targetLevel) {
    const to = wireMeta.targetLevel as AutonomyLevel;
    if (graduationAccepted(ans, to)) {
      const cfgPath = join(home, 'config.json');
      const cfg = loadFleetConfig(cfgPath);
      if (isGuest(cfg)) {
        journal(home, `guest refused graduation → ${to} (via ${id})`);
      } else {
        cfg.autonomy = { ...cfg.autonomy, level: to };
        saveFleetConfig(cfg, cfgPath);
        result.graduatedTo = to;
        journal(home, `graduated autonomy → ${to} (via ${id})`);
      }
    }
  }
  if (wireMeta.choiceId && wireMeta.sessionId) {
    result.wire = { choiceId: wireMeta.choiceId, sessionId: wireMeta.sessionId };
    result.spool = writeDecisionSpool(
      {
        ref: id,
        answer: ans,
        choiceId: wireMeta.choiceId,
        sessionId: wireMeta.sessionId,
        writtenAt: new Date().toISOString(),
      },
      home,
    );
  }
  return result;
}

/** List open decision stubs (filenames without .md). */
export function listOpenDecisions(home = FLEET_HOME): string[] {
  const dir = join(home, 'decisions', 'open');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith('.md') && n.length > 3)
    .map((n) => n.replace(/\.md$/, ''))
    .toSorted();
}
