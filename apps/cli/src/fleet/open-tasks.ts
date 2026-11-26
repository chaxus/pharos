/**
 * Open workbench tasks waiting to become sessions (lease → dispatch).
 * Proposed tasks stay in proposals.ts until the owner approves a P-xxxx batch.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FLEET_HOME } from './home.ts';

export type OpenTask = {
  id: string;
  title: string;
  agent: string;
  source: string;
  body: string;
  created: string;
};

function meta(text: string, key: string): string | undefined {
  const m = text.match(new RegExp(`^-\\s*${key}:\\s*(.+)$`, 'mi'));
  return m?.[1]?.trim();
}

/** Tasks with `status: open` — owner-approved or owner-created, ready to run. */
export function listOpenTasks(home = FLEET_HOME): OpenTask[] {
  const dir = join(home, 'tasks');
  if (!existsSync(dir)) return [];
  const out: OpenTask[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    if ((meta(text, 'status') ?? '').toLowerCase() !== 'open') continue;
    const id = name.replace(/\.md$/, '');
    const title = text.match(/^#\s+[^\n·]+·\s*(.+)$/m)?.[1]?.trim() || id;
    const bodyStart = text.indexOf('\n\n');
    const body = bodyStart >= 0 ? text.slice(bodyStart).trim() : title;
    out.push({
      id,
      title,
      agent: meta(text, 'agent') ?? 'dispatcher',
      source: meta(text, 'source') ?? 'owner',
      body,
      created: meta(text, 'created') ?? new Date(0).toISOString(),
    });
  }
  return out.toSorted((a, b) => a.created.localeCompare(b.created));
}

/** Flip status after a successful dispatch (active) or when the run ends (done/failed). */
export function setTaskStatus(id: string, status: 'open' | 'active' | 'done' | 'failed', home = FLEET_HOME): boolean {
  const path = join(home, 'tasks', `${id}.md`);
  if (!existsSync(path)) return false;
  let text = readFileSync(path, 'utf8');
  if (!/^- status:\s*\S+/im.test(text)) {
    text = text.replace(/^(#.+)\n\n/m, `$1\n\n- status: ${status}\n\n`);
  } else {
    text = text.replace(/^- status:\s*\S+/im, `- status: ${status}`);
  }
  writeFileSync(path, text);
  return true;
}
