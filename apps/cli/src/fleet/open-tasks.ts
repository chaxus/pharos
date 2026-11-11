/**
 * Open fleet tasks ready for lease + dispatch (status: open).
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
  trust?: string;
  tags?: string[];
  path: string;
};

function meta(text: string, key: string): string | undefined {
  const m = text.match(new RegExp(`^-\\s*${key}:\\s*(.+)$`, 'mi'));
  return m?.[1]?.trim();
}

export function listOpenTasks(home = FLEET_HOME): OpenTask[] {
  const dir = join(home, 'tasks');
  if (!existsSync(dir)) return [];
  const out: OpenTask[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    const path = join(dir, name);
    const text = readFileSync(path, 'utf8');
    if ((meta(text, 'status') ?? '').toLowerCase() !== 'open') continue;
    const id = name.replace(/\.md$/, '');
    const title = text.match(/^#\s+[^\n·]+·\s*(.+)$/m)?.[1]?.trim() || id;
    const tags = meta(text, 'tags');
    const body = text
      .split('\n')
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('- '))
      .join('\n')
      .trim();
    out.push({
      id,
      title,
      agent: meta(text, 'agent') ?? 'dispatcher',
      source: meta(text, 'source') ?? 'owner',
      body: body || title,
      trust: meta(text, 'trust'),
      ...(tags
        ? {
            tags: tags
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean),
          }
        : {}),
      path,
    });
  }
  return out.toSorted((a, b) => a.id.localeCompare(b.id));
}

/** Mark a task as claimed/running after a successful lease + dispatch. */
export function markTaskRunning(id: string, home = FLEET_HOME): void {
  const path = join(home, 'tasks', `${id}.md`);
  if (!existsSync(path)) return;
  const text = readFileSync(path, 'utf8');
  writeFileSync(path, text.replace(/^- status:\s*\S+/im, '- status: running'));
}
