/**
 * Local fleet task + decision files — the offline half of noop's add / decide.
 * Live sessions still go through the relay; these files are the workbench the
 * dispatcher and journal read.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, appendFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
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

export type DecideResult = { ref: string; answer: string; path: string };

/**
 * Record an owner decision locally (D-xxxx / P-xxxx / free ref).
 * Closing a matching open file under decisions/open/ when present.
 */
export function decideLocal(ref: string, answer: string, home = FLEET_HOME): DecideResult {
  const id = ref.trim();
  const ans = answer.trim();
  if (!id || !ans) throw new Error('usage: agents decide <ref> <answer>');
  const closedDir = join(home, 'decisions', 'closed');
  mkdirSync(closedDir, { recursive: true });
  const openPath = join(home, 'decisions', 'open', `${id}.md`);
  const path = join(closedDir, `${id}.md`);
  let prior = '';
  if (existsSync(openPath)) {
    prior = readFileSync(openPath, 'utf8');
    unlinkSync(openPath);
  }
  const text = [
    `# ${id}`,
    '',
    `- answer: ${ans}`,
    `- closed: ${new Date().toISOString()}`,
    '',
    prior.trim() ? prior.trim() : '_Recorded from `agents decide`._',
    '',
  ].join('\n');
  writeFileSync(path, text);
  journal(home, `decided ${id} → ${ans}`);
  return { ref: id, answer: ans, path };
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
