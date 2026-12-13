import { describe, it, expect } from 'vitest';
import {
  captureLocalTerminal,
  listLocalTerminals,
  parseHerdrPanes,
  parseTmuxPanes,
  sendToLocalTerminal,
} from '../src/terminal-adopt.ts';

describe('local terminal adoption (herdr / tmux)', () => {
  it('parses tmux and herdr pane outputs cleanly', () => {
    const tmux = parseTmuxPanes('dev:0.0\tdev · editor\t/tmp/repo\tnvim\nwork:1.0\twork · tests\t/tmp/app\tvitest\n');
    expect(tmux).toHaveLength(2);
    expect(tmux[0]).toEqual({
      backend: 'tmux',
      target: 'dev:0.0',
      title: 'dev · editor',
      cwd: '/tmp/repo',
      command: 'nvim',
    });

    const herdr = parseHerdrPanes(
      JSON.stringify({ sessions: [{ id: 'h-1', name: 'claude-fix', cwd: '/tmp/repo', status: 'running' }] }),
    );
    expect(herdr).toHaveLength(1);
    expect(herdr[0]).toEqual({
      backend: 'herdr',
      target: 'h-1',
      title: 'claude-fix',
      cwd: '/tmp/repo',
      command: 'running',
    });
  });

  it('silently returns empty list when neither herdr nor tmux is available', () => {
    const panes = listLocalTerminals(() => {
      throw new Error('ENOENT');
    });
    expect(panes).toEqual([]);
  });

  it('captures scrollback and sends input for both backends', () => {
    const calls: { cmd: string; args: string[] }[] = [];
    const exec = (cmd: string, args: string[]) => {
      calls.push({ cmd, args });
      return 'line 1\nline 2\n';
    };

    const out = captureLocalTerminal('tmux', 'dev:0.0', 50, exec);
    expect(out).toContain('line 2');
    expect(calls[0]).toEqual({ cmd: 'tmux', args: ['capture-pane', '-p', '-t', 'dev:0.0', '-S', '-50'] });

    sendToLocalTerminal('tmux', 'dev:0.0', 'ls -la', true, exec);
    expect(calls[1]).toEqual({ cmd: 'tmux', args: ['send-keys', '-t', 'dev:0.0', '-l', 'ls -la'] });
    expect(calls[2]).toEqual({ cmd: 'tmux', args: ['send-keys', '-t', 'dev:0.0', 'Enter'] });

    sendToLocalTerminal('herdr', 'h-1', 'git status', true, exec);
    expect(calls[3]).toEqual({ cmd: 'herdr', args: ['send', 'h-1', 'git status\n'] });
  });
});
