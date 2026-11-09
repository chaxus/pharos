/**
 * Decision-card helpers: option parsing, owner replies, and the "ignore" path.
 * The judge prompt and on-disk I/O live with the daemon (later slice); this
 * module stays pure so the console and CLI can share it.
 *
 * Semantics ported from huacnlee/noop (MIT) `src/decisions.ts`.
 */

/** Leading option letter/number of an answer ("B: merge…" → "B"; "1,3" → "1,3"). */
export function choice(s: string | undefined): string {
  const t = (s ?? '').trim();
  const m = t.match(/^([A-Za-z]|\d+(?:\s*[,，]\s*\d+)*)(?=$|[\s:：.)、,，])/);
  return m ? m[1]!.replace(/\s/g, '').replace(/，/g, ',').toUpperCase() : t.toLowerCase();
}

/** Owner skipped the card without choosing — not a rejection. */
export const IGNORE = 'ignore';

/** Match `D-0012 A`, `P-0003 1,3`, `D-0012 override: …`. */
const ANSWER = /\b([DLP]-[A-Z]?\d{4})\b[\s:：,，-]*(.+)/s;

export type ParsedReply =
  | { kind: 'answer'; id: string; answer: string }
  | { kind: 'override'; id: string; answer: string }
  | { kind: 'ignore'; id: string }
  | null;

/** Pull a decision / proposals reply out of free text (chat, push, Slack). */
export function parseReply(text: string): ParsedReply {
  const m = ANSWER.exec(text.trim());
  if (!m) return null;
  const id = m[1]!;
  const rest = m[2]!.trim();
  if (/^(忽略|ignore)\b/i.test(rest)) return { kind: 'ignore', id };
  if (/^override\b/i.test(rest)) {
    return { kind: 'override', id, answer: rest.replace(/^override\s*:?\s*/i, '').trim() };
  }
  return { kind: 'answer', id, answer: rest };
}

export type JudgeVerdict = 'decided' | 'sent_back' | 'hold';

export type ShadowScore = {
  shadowAgree?: 'yes' | 'no';
  overrodeRecommendation?: boolean;
  lessonLine?: string;
};

/**
 * Score the judge's shadow answer against the owner's, and optionally draft a
 * lesson line when the owner overrode the agent's recommendation.
 */
export function learnFromOwnerAnswer(input: {
  id: string;
  agent?: string;
  question: string;
  recommendation?: string;
  shadowVerdict?: string;
  shadowAnswer?: string;
  kind?: string;
  answer: string;
  today: string;
}): ShadowScore {
  const out: ShadowScore = {};
  if (input.shadowVerdict && input.shadowAnswer) {
    out.shadowAgree = choice(input.shadowAnswer) === choice(input.answer) ? 'yes' : 'no';
  }
  if (input.recommendation && input.kind !== 'proposals' && choice(input.recommendation) !== choice(input.answer)) {
    out.overrodeRecommendation = true;
    const judgeBit = input.shadowAnswer ? ` (judge would have said「${input.shadowAnswer}」)` : '';
    out.lessonLine =
      `- ${input.today} ${input.id}` +
      `${input.agent ? ` [${input.agent}]` : ''}` +
      ` Q「${input.question}」: agent recommended「${input.recommendation}」,` +
      ` owner chose **${input.answer}**${judgeBit}`;
  }
  return out;
}

/**
 * Turn "#747" / "nsh #747" into a Markdown link when the repository is known
 * from surrounding GitHub URLs or an explicit owner/repo#n form.
 */
export function linkRefs(text: string, context = '', fallbackSlug?: string | null): string {
  const seen = new Map<string, string>();
  for (const m of `${text}\n${context}`.matchAll(/github\.com\/([\w.-]+)\/([\w.-]+)\/(?:pull|issues)\/\d+/g)) {
    seen.set(m[2]!.toLowerCase(), `${m[1]}/${m[2]}`);
  }
  const slugOf = (name?: string) =>
    (name && seen.get(name.toLowerCase())) || fallbackSlug || (seen.size === 1 ? [...seen.values()][0] : null);

  return text
    .replace(
      /(^|[^\w/[#])([\w.-]+\/[\w.-]+)#(\d+)\b/g,
      (_all, pre: string, slug: string, n: string) => `${pre}[${slug}#${n}](https://github.com/${slug}/pull/${n})`,
    )
    .replace(
      /(^|[^\w/[#])(?:([\w.-]+)( ?))?#(\d+)\b/g,
      (all: string, pre: string, name: string | undefined, sp: string, n: string) => {
        const named = !!name && seen.has(name.toLowerCase());
        if (name && !named && !sp && !/^(pr|issue)s?$/i.test(name)) return all;
        const slug = slugOf(named ? name : undefined);
        if (!slug) return all;
        return `${pre}${name && !named ? name + sp : ''}[${named ? `${name}#${n}` : `#${n}`}](https://github.com/${slug}/pull/${n})`;
      },
    );
}
