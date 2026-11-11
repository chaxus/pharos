/**
 * Shadow-judge prompt + reply parsing. Pure: the daemon feeds context and
 * optionally invokes a local command; this module never talks to a model.
 */
import { choice, type JudgeVerdict } from './decisions.ts';

export type JudgeCardInput = {
  id: string;
  question: string;
  options: string[];
  recommendation?: string;
  kind?: string;
  agent?: string;
  /** Recent lesson lines (owner overrides), newest last. */
  lessons?: string[];
  /** Short principles excerpt. */
  principles?: string;
};

export type JudgeOutput = {
  verdict: JudgeVerdict;
  answer: string;
  reason?: string;
};

/** Build the prompt a local judge command (or human) should answer. */
export function buildJudgePrompt(card: JudgeCardInput): string {
  const opts = card.options.length
    ? card.options.map((o, i) => `${String.fromCharCode(65 + i)}. ${o}`).join('\n')
    : '(free text)';
  const lessons =
    card.lessons && card.lessons.length
      ? card.lessons
          .slice(-8)
          .map((l) => `- ${l.replace(/^- /, '')}`)
          .join('\n')
      : '(none)';
  return [
    'You are the fleet shadow judge. Decide what the owner would pick.',
    'Never unlock hard gates. Prefer hold when unsure.',
    '',
    `Card: ${card.id}${card.agent ? ` [${card.agent}]` : ''}${card.kind ? ` kind=${card.kind}` : ''}`,
    `Question: ${card.question}`,
    'Options:',
    opts,
    card.recommendation ? `Agent recommendation: ${card.recommendation}` : 'Agent recommendation: (none)',
    '',
    'Owner principles (excerpt):',
    (card.principles ?? '').trim() || '(none)',
    '',
    'Recent lessons (owner overrides):',
    lessons,
    '',
    'Reply with exactly one line:',
    'VERDICT <decided|sent_back|hold> ANSWER <option or text> REASON <short>',
  ].join('\n');
}

const LINE = /^\s*VERDICT\s+(decided|sent_back|hold)\s+ANSWER\s+(\S+)\s*(?:REASON\s+(.+))?$/i;

/** Parse a judge command's stdout (first matching line wins). */
export function parseJudgeOutput(text: string): JudgeOutput | null {
  for (const raw of text.split(/\r?\n/)) {
    const m = LINE.exec(raw.trim());
    if (!m) continue;
    const verdict = m[1]!.toLowerCase() as JudgeVerdict;
    const answer = choice(m[2]!);
    const reason = m[3]?.trim();
    return { verdict, answer, ...(reason ? { reason } : {}) };
  }
  // Soft fallback: a bare option letter/number on its own line.
  const bare = text
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => /^[A-Za-z]$|^\d+(?:\s*,\s*\d+)*$|^(all|none|hold|ignore)$/i.test(l));
  if (bare) {
    const answer = choice(bare);
    if (answer === 'HOLD' || answer === 'hold') return { verdict: 'hold', answer: 'hold' };
    return { verdict: 'decided', answer };
  }
  return null;
}

/**
 * Offline heuristic when no judge command is configured: follow the
 * recommendation unless a lesson line cites this card id or a clear prior
 * override for the same question fragment.
 */
export function heuristicJudge(card: JudgeCardInput): JudgeOutput {
  const q = card.question.toLowerCase();
  for (const line of (card.lessons ?? []).toReversed()) {
    const low = line.toLowerCase();
    if (card.id && low.includes(card.id.toLowerCase()) && /owner chose\s+\*\*([^*]+)\*\*/i.test(line)) {
      const m = line.match(/owner chose\s+\*\*([^*]+)\*\*/i);
      if (m) return { verdict: 'decided', answer: choice(m[1]!), reason: 'lesson for this card' };
    }
    const frag = q.slice(0, 32);
    if (frag.length >= 12 && low.includes(frag) && /owner chose\s+\*\*([^*]+)\*\*/i.test(line)) {
      const m = line.match(/owner chose\s+\*\*([^*]+)\*\*/i);
      if (m) return { verdict: 'decided', answer: choice(m[1]!), reason: 'lesson for similar question' };
    }
  }
  if (card.recommendation?.trim()) {
    return { verdict: 'decided', answer: choice(card.recommendation), reason: 'follow recommendation' };
  }
  return { verdict: 'hold', answer: 'hold', reason: 'no recommendation' };
}
