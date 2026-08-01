/**
 * 终端视图 —— 把 xterm.js 绑到一条中转终端会话 (PtySession)。
 *
 * 双向 I/O 都经我们的手：输入 (onInput)/输出 (onOutput) 可喂给日志层 (IndexedDB)。
 */

import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import type { PtySession } from './relay.ts';

export interface TerminalHooks {
  /** 用户输入（原始按键流）。 */
  onInput?: (data: string) => void;
  /** 终端输出（含转义序列）。 */
  onOutput?: (data: string) => void;
  onExit?: (code: number) => void;
}

/** 从容器上读 ranui token，映射到 xterm 主题。 */
function themeFrom(el: HTMLElement) {
  const cs = getComputedStyle(el);
  const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
  return {
    background: v('--ran-color-bg', '#000000'),
    foreground: v('--ran-color-text', '#ededed'),
    cursor: v('--ran-color-text', '#ededed'),
    selectionBackground: v('--ran-blue-400', '#003674'),
  };
}

export interface MountedTerminal {
  term: Terminal;
  refit(): void;
  dispose(): void;
}

export function mountTerminal(container: HTMLElement, session: PtySession, hooks: TerminalHooks = {}): MountedTerminal {
  const term = new Terminal({
    cursorBlink: true,
    fontFamily:
      "var(--ran-font-mono, 'Geist Mono', ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace)",
    fontSize: 13,
    lineHeight: 1.3,
    theme: themeFrom(container),
    allowProposedApi: true,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(container);
  fit.fit();

  // 打开会话后按当前尺寸同步一次
  session.resize(term.cols, term.rows);

  term.onData((d) => {
    hooks.onInput?.(d);
    session.write(d);
  });
  term.onResize(({ cols, rows }) => session.resize(cols, rows));

  session.onData((d) => {
    term.write(d);
    hooks.onOutput?.(d);
  });
  session.onExit((code) => {
    term.writeln(`\r\n\x1b[90m[会话结束 code=${code}]\x1b[0m`);
    hooks.onExit?.(code);
  });

  const onResize = () => {
    try {
      fit.fit();
    } catch {
      /* ignore */
    }
  };
  window.addEventListener('resize', onResize);

  return {
    term,
    refit: onResize,
    dispose: () => {
      window.removeEventListener('resize', onResize);
      session.close();
      term.dispose();
    },
  };
}
