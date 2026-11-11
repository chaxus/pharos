/**
 * Bridge live session choice cards ↔ on-disk decisions/.
 * Parking a card writes D-xxxx; answering (wire or decide) closes it and scores shadow.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionEvent } from '@alixex/agents-protocol';
import { FLEET_HOME, fleetSeeded } from './home.ts';
import { closeOpenDecision, decisionMeta } from './proposals.ts';

function nextDecisionId(home: string): string {
  const open = join(home, 'decisions', 'open');
  const closed = join(home, 'decisions', 'closed');
  mkdirSync(open, { recursive: true });
  mkdirSync(closed, { recursive: true });
  let max = 0;
  for (const dir of [open, closed]) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const m = name.match(/^D-(\d+)/i);
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  return `D-${String(max + 1).padStart(4, '0')}`;
}

function findOpenByChoiceId(choiceId: string, home: string): string | null {
  const dir = join(home, 'decisions', 'open');
  if (!existsSync(dir)) return null;
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    if (decisionMeta(text, 'choiceId') === choiceId) return name.replace(/\.md$/, '');
  }
  return null;
}

/** Mirror a session event onto the fleet workbench when seeded. */
export function mirrorChoiceEvent(sessionId: string, event: SessionEvent, home = FLEET_HOME): void {
  if (!fleetSeeded(home)) return;
  if (event.kind === 'choice') {
    if (findOpenByChoiceId(event.req.choiceId, home)) return;
    const id = nextDecisionId(home);
    const opts = event.req.options ?? [];
    const recommendation = event.req.recommendation;
    const body = [
      `# ${id} · ${event.req.question.slice(0, 80)}`,
      '',
      `- kind: decision`,
      `- created: ${new Date(event.ts).toISOString()}`,
      `- sessionId: ${sessionId}`,
      `- choiceId: ${event.req.choiceId}`,
      recommendation ? `- recommendation: ${recommendation}` : null,
      opts.length ? `- options: ${opts.join(' | ')}` : null,
      // Shadow left blank — the next fleet tick runs the judge pass.
      '',
      event.req.question,
      '',
      ...(event.req.summary ? [event.req.summary, ''] : []),
    ]
      .filter((l) => l !== null)
      .join('\n');
    writeFileSync(join(home, 'decisions', 'open', `${id}.md`), body);
    return;
  }
  if (event.kind === 'choiceAnswer') {
    const id = findOpenByChoiceId(event.choiceId, home);
    if (!id) return;
    closeOpenDecision(id, event.ignored ? 'ignore' : event.answer, home);
  }
}

/** Look up wire ids stored on an open decision file. */
export function wireRefsForDecision(
  ref: string,
  home = FLEET_HOME,
): {
  choiceId?: string;
  sessionId?: string;
  kind?: string;
  items?: string[];
  targetLevel?: string;
  fromLevel?: string;
} {
  const path = join(home, 'decisions', 'open', `${ref}.md`);
  if (!existsSync(path)) return {};
  const text = readFileSync(path, 'utf8');
  const items = decisionMeta(text, 'items');
  return {
    choiceId: decisionMeta(text, 'choiceId'),
    sessionId: decisionMeta(text, 'sessionId'),
    kind: decisionMeta(text, 'kind'),
    targetLevel: decisionMeta(text, 'targetLevel'),
    fromLevel: decisionMeta(text, 'fromLevel'),
    ...(items
      ? {
          items: items
            .split(/[,，\s]+/)
            .map((s) => s.trim())
            .filter(Boolean),
        }
      : {}),
  };
}
