/**
 * Propose autonomy graduation when shadow-judge evidence clears the bar.
 * Never writes config.json — only opens a D-xxxx card for the owner.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { judgeAccuracy, level, shouldProposeGraduation, type FleetConfig } from '@alixex/agents-fleet';
import { FLEET_HOME } from './home.ts';
import { decisionMeta } from './proposals.ts';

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

function hasOpenGraduation(home: string): boolean {
  const dir = join(home, 'decisions', 'open');
  if (!existsSync(dir)) return false;
  return readdirSync(dir).some((name) => {
    if (!name.endsWith('.md')) return false;
    const text = readFileSync(join(dir, name), 'utf8');
    return (decisionMeta(text, 'kind') ?? '').toLowerCase() === 'graduation';
  });
}

/** Scan closed decisions into the shape `judgeAccuracy` expects. */
export function loadClosedDecisionScores(home = FLEET_HOME): Array<{
  shadowVerdict?: string;
  shadowAgree?: string;
  answeredBy?: string;
  agent?: string;
  overrodeRecommendation?: boolean;
}> {
  const dir = join(home, 'decisions', 'closed');
  if (!existsSync(dir)) return [];
  const rows = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    const text = readFileSync(join(dir, name), 'utf8');
    rows.push({
      shadowVerdict: decisionMeta(text, 'shadowVerdict'),
      shadowAgree: decisionMeta(text, 'shadowAgree'),
      answeredBy: decisionMeta(text, 'answeredBy'),
      agent: decisionMeta(text, 'agent'),
      overrodeRecommendation: /overrodeRecommendation|owner chose/i.test(text),
    });
  }
  return rows;
}

function ownerAcceptRate(rows: ReturnType<typeof loadClosedDecisionScores>): number | null {
  const scored = rows.filter((r) => (r.answeredBy ?? '').startsWith('owner') && r.shadowAgree);
  // Prefer recommendation agreement: shadowAgree yes ≈ judge matched owner;
  // also count closed cards that did not record an override lesson as accept.
  if (!scored.length) return null;
  const agree = scored.filter((r) => r.shadowAgree === 'yes').length;
  return +(agree / scored.length).toFixed(2);
}

/**
 * Open at most one graduation card when metrics clear. Returns the new id or null.
 */
export function maybeProposeGraduation(cfg: FleetConfig, home = FLEET_HOME): string | null {
  if (hasOpenGraduation(home)) return null;
  const current = level(cfg);
  const rows = loadClosedDecisionScores(home);
  const accuracy = judgeAccuracy(rows);
  const accept = ownerAcceptRate(rows);
  const proposal = shouldProposeGraduation({
    current,
    accuracy: accuracy.accuracy,
    samples: accuracy.samples,
    ownerAcceptRate: accept,
  });
  if (!proposal) return null;

  const id = nextDecisionId(home);
  const body = [
    `# ${id} · graduate to ${proposal.to}`,
    '',
    `- kind: graduation`,
    `- created: ${new Date().toISOString()}`,
    `- targetLevel: ${proposal.to}`,
    `- fromLevel: ${proposal.from}`,
    `- recommendation: ${proposal.recommendation}`,
    `- options: ${proposal.options.join(' | ')}`,
    `- shadowVerdict: decided`,
    `- shadowAnswer: ${proposal.recommendation}`,
    '',
    proposal.question,
    '',
    `Evidence: ${proposal.evidence}`,
    '',
    'Reply A to graduate, B to stay. Only the owner changes autonomy.',
    '',
  ].join('\n');
  writeFileSync(join(home, 'decisions', 'open', `${id}.md`), body);
  return id;
}
