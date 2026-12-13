/**
 * Optional local terminal session adoption (`herdr` and `tmux`).
 *
 * Lets Pharos inspect and send input to terminal panes the user already opened
 * manually on their machine — silently returning an empty list when neither tool
 * is installed. Never modifies permissions or kills panes.
 */
import { execFileSync } from 'node:child_process';
import type { LocalTerminalPane } from '@alixex/agents-protocol';

const MAX_CAPTURE_LINES = 200;
const MAX_CAPTURE_CHARS = 12_000;

export type ExecFn = (cmd: string, args: string[]) => string;

const defaultExec: ExecFn = (cmd, args) =>
  execFileSync(cmd, args, {
    encoding: 'utf8',
    timeout: 4_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

export function parseTmuxPanes(raw: string): LocalTerminalPane[] {
  const panes: LocalTerminalPane[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const [target, title, cwd, command] = trimmed.split('\t');
    if (!target) continue;
    panes.push({
      backend: 'tmux',
      target,
      title: title || target,
      cwd: cwd || '',
      command: command || '',
    });
  }
  return panes;
}

export function parseHerdrPanes(raw: string): LocalTerminalPane[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { sessions?: unknown[] }).sessions)
        ? (parsed as { sessions: unknown[] }).sessions
        : [];
    const panes: LocalTerminalPane[] = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const target = String(rec.id ?? rec.name ?? rec.target ?? '').trim();
      if (!target) continue;
      panes.push({
        backend: 'herdr',
        target,
        title: String(rec.title ?? rec.name ?? target),
        cwd: String(rec.cwd ?? rec.dir ?? ''),
        command: String(rec.command ?? rec.status ?? 'herdr'),
      });
    }
    return panes;
  } catch {
    return [];
  }
}

export function listLocalTerminals(exec: ExecFn = defaultExec): LocalTerminalPane[] {
  const panes: LocalTerminalPane[] = [];
  try {
    const raw = exec('herdr', ['list', '--json']);
    panes.push(...parseHerdrPanes(raw));
  } catch {
    // herdr not installed or no daemon running
  }
  try {
    const raw = exec('tmux', [
      'list-panes',
      '-a',
      '-F',
      '#{session_name}:#{window_index}.#{pane_index}\t#{session_name} · #{window_name}\t#{pane_current_path}\t#{pane_current_command}',
    ]);
    panes.push(...parseTmuxPanes(raw));
  } catch {
    // tmux not installed or no server running
  }
  return panes;
}

export function captureLocalTerminal(
  backend: 'herdr' | 'tmux',
  target: string,
  lines = 80,
  exec: ExecFn = defaultExec,
): string {
  const safeTarget = target.trim();
  if (!safeTarget || /[\r\n]/.test(safeTarget)) throw new Error('Invalid terminal target');
  const clamped = Math.max(10, Math.min(MAX_CAPTURE_LINES, Math.floor(lines || 80)));
  let raw: string;
  if (backend === 'herdr') {
    raw = exec('herdr', ['capture', safeTarget, '--lines', String(clamped)]);
  } else {
    raw = exec('tmux', ['capture-pane', '-p', '-t', safeTarget, '-S', `-${clamped}`]);
  }
  return raw.length > MAX_CAPTURE_CHARS ? raw.slice(-MAX_CAPTURE_CHARS) : raw;
}

export function sendToLocalTerminal(
  backend: 'herdr' | 'tmux',
  target: string,
  text: string,
  enter = true,
  exec: ExecFn = defaultExec,
): void {
  const safeTarget = target.trim();
  if (!safeTarget || /[\r\n]/.test(safeTarget)) throw new Error('Invalid terminal target');
  if (backend === 'herdr') {
    exec('herdr', ['send', safeTarget, enter ? `${text}\n` : text]);
    return;
  }
  if (text) {
    exec('tmux', ['send-keys', '-t', safeTarget, '-l', text]);
  }
  if (enter) {
    exec('tmux', ['send-keys', '-t', safeTarget, 'Enter']);
  }
}
