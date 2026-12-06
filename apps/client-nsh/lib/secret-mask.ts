/**
 * Client-side secret redaction (inspired by deepseek-harness `ui-secret-mask`).
 *
 * Masks common API keys, OAuth/Bearer tokens, and `.env` assignments in tool outputs
 * and file previews by default so shoulder-surfing on a phone never exposes live secrets.
 */

const TOKEN_PATTERNS: { re: RegExp; keepPrefix: number }[] = [
  // OpenAI / Anthropic / Stripe style sk-... keys
  { re: /\b(sk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{16,})\b/g, keepPrefix: 6 },
  // GitHub personal / OAuth / fine-grained tokens
  { re: /\b((?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{16,})\b/g, keepPrefix: 5 },
  // Google API keys (AIza...)
  { re: /\b(AIza[0-9A-Za-z_-]{20,})\b/g, keepPrefix: 6 },
  // AWS access key IDs
  { re: /\b((?:AKIA|ASIA)[0-9A-Z]{16})\b/g, keepPrefix: 6 },
];

const BEARER_RE = /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{16,})\b/gi;
const ENV_ASSIGN_RE =
  /^([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS|CREDENTIAL)[A-Z0-9_]*\s*=\s*)(["']?)([^\s"'#]{8,})(\2)/gm;

function maskToken(value: string, keepPrefix: number): string {
  const head = value.slice(0, keepPrefix);
  const tail = value.slice(-4);
  return `${head}••••${tail}`;
}

/** Return redacted text and whether any secret was found. */
export function maskSecrets(text: string): { text: string; maskedCount: number } {
  let out = text;
  let maskedCount = 0;

  for (const { re, keepPrefix } of TOKEN_PATTERNS) {
    out = out.replace(re, (match) => {
      maskedCount++;
      return maskToken(match, keepPrefix);
    });
  }

  out = out.replace(BEARER_RE, (_all, prefix: string, tok: string) => {
    maskedCount++;
    return `${prefix}${maskToken(tok, 4)}`;
  });

  out = out.replace(ENV_ASSIGN_RE, (_all, lhs: string, q: string, val: string) => {
    if (val.includes('••••')) return `${lhs}${q}${val}${q}`;
    maskedCount++;
    return `${lhs}${q}${maskToken(val, 3)}${q}`;
  });

  return { text: out, maskedCount };
}
