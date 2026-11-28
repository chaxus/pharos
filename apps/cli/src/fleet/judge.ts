/**
 * Shadow-judge pass over open decision cards.
 * Chain: optional `judge.command` → (if cfg.judge.sdk) Agent SDK → lessons-aware heuristic.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildJudgePrompt,
  heuristicJudge,
  parseJudgeOutput,
  type FleetConfig,
  type JudgeCardInput,
  type JudgeOutput,
} from '@alixex/agents-fleet';
import { FLEET_HOME } from './home.ts';
import { decisionMeta } from './proposals.ts';
import { invokeJudgeSdk } from './judge-sdk.ts';

function metaLines(text: string): JudgeCardInput {
  const id = text.match(/^#\s+(\S+)/)?.[1] ?? 'unknown';
  const options = (decisionMeta(text, 'options') ?? '')
    .split(/\s*\|\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const body = text
    .split('\n')
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('- '))
    .join('\n')
    .trim();
  return {
    id,
    question: body.split('\n')[0]?.trim() || id,
    options,
    recommendation: decisionMeta(text, 'recommendation'),
    kind: decisionMeta(text, 'kind'),
    agent: decisionMeta(text, 'agent'),
  };
}

function loadLessons(home: string): string[] {
  const path = join(home, 'memory', 'lessons.md');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('- '));
}

function loadPrinciples(home: string): string {
  const path = join(home, 'memory', 'principles.md');
  if (!existsSync(path)) return '';
  return readFileSync(path, 'utf8').slice(0, 2000);
}

function appendJudgeFeedback(home: string, line: string): void {
  const path = join(home, 'memory', 'judge-feedback.md');
  mkdirSync(join(home, 'memory'), { recursive: true });
  if (!existsSync(path)) writeFileSync(path, '# Judge feedback\n\n');
  appendFileSync(path, `- ${new Date().toISOString()} ${line}\n`);
}

function writeShadow(path: string, text: string, out: JudgeOutput): void {
  let next = text;
  if (/- shadowVerdict:/i.test(next)) {
    next = next.replace(/^- shadowVerdict:\s*.+$/im, `- shadowVerdict: ${out.verdict}`);
    next = next.replace(/^- shadowAnswer:\s*.+$/im, `- shadowAnswer: ${out.answer}`);
  } else if (/- created:/i.test(next)) {
    next = next.replace(/(- created:[^\n]*\n)/i, `$1- shadowVerdict: ${out.verdict}\n- shadowAnswer: ${out.answer}\n`);
  } else {
    next = `${next.trimEnd()}\n\n- shadowVerdict: ${out.verdict}\n- shadowAnswer: ${out.answer}\n`;
  }
  writeFileSync(path, next);
}

/** Run `judge.command` with the prompt on stdin; null on miss/timeout/failure. */
export function invokeJudgeCommand(cfg: FleetConfig, prompt: string): Promise<string | null> {
  const command = cfg.judge?.command?.trim();
  if (!command) return Promise.resolve(null);
  const args = cfg.judge?.args ?? [];
  const timeoutMs = cfg.judge?.timeoutMs ?? 45_000;
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let settled = false;
    const done = (value: string | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done(null);
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.on('error', () => {
      clearTimeout(timer);
      done(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done(code === 0 && stdout.trim() ? stdout : null);
    });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

export type JudgePassResult = {
  judged: string[];
  source: 'command' | 'sdk' | 'heuristic' | 'mixed';
};

export type JudgeInvoke = (prompt: string) => Promise<string | null>;

/**
 * Fill shadow fields on open cards that lack them. Existing shadows are left alone
 * (owner-facing consistency); re-judge by deleting the shadow lines.
 *
 * Chain per card: `invoke` (command) → `invokeSdk` when `cfg.judge.sdk` → heuristic.
 */
export async function runJudgePass(
  cfg: FleetConfig,
  home = FLEET_HOME,
  invoke: JudgeInvoke = (p) => invokeJudgeCommand(cfg, p),
  invokeSdk: JudgeInvoke = (p) => invokeJudgeSdk(p, home, cfg.judge?.timeoutMs),
): Promise<JudgePassResult> {
  if (cfg.judge?.enabled === false) return { judged: [], source: 'heuristic' };
  const dir = join(home, 'decisions', 'open');
  if (!existsSync(dir)) return { judged: [], source: 'heuristic' };
  const lessons = loadLessons(home);
  const principles = loadPrinciples(home);
  const judged: string[] = [];
  let usedCommand = false;
  let usedSdk = false;
  let usedHeuristic = false;

  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.md')) continue;
    const path = join(dir, name);
    const text = readFileSync(path, 'utf8');
    if (decisionMeta(text, 'shadowVerdict')) continue;
    const card = { ...metaLines(text), lessons, principles };
    const prompt = buildJudgePrompt(card);
    let out: JudgeOutput | null = null;

    const raw = await invoke(prompt);
    if (raw) {
      out = parseJudgeOutput(raw);
      if (out) usedCommand = true;
    }
    if (!out && cfg.judge?.sdk) {
      const sdkRaw = await invokeSdk(prompt);
      if (sdkRaw) {
        out = parseJudgeOutput(sdkRaw);
        if (out) usedSdk = true;
      }
    }
    if (!out) {
      out = heuristicJudge(card);
      usedHeuristic = true;
    }
    writeShadow(path, text, out);
    appendJudgeFeedback(home, `${card.id} ${out.verdict} → ${out.answer}${out.reason ? ` (${out.reason})` : ''}`);
    judged.push(card.id);
  }

  const kinds = [usedCommand, usedSdk, usedHeuristic].filter(Boolean).length;
  const source: JudgePassResult['source'] =
    kinds > 1 ? 'mixed' : usedCommand ? 'command' : usedSdk ? 'sdk' : 'heuristic';
  return { judged, source };
}
