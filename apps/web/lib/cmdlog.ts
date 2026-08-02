/**
 * 命令日志切分 —— 把终端 I/O 流切成「一条命令：输入 + 输出 (+退出码)」。
 *
 * 优先用 shell 的 OSC 133 提示符标记（精确、带退出码）：
 *   133;A 提示符开始 · 133;B 命令开始 · 133;C 执行(输出开始) · 133;D;<code> 结束
 * 若 shell 没发 OSC 133，回退到「Enter 分隔」启发式（把输入行 + 其后输出记为一条）。
 * 启用精确模式见 docs/shell-integration.md。
 */

export interface CommandRecord {
  input: string;
  output: string;
  ts: number;
  exitCode?: number;
}

// 下面两个正则**必须**匹配控制字符——终端转义序列本来就是由它们构成的,
// 这正是 no-control-regex 该被豁免的场景,不是笔误。
// OSC 133 ; <A|B|C|D> [;payload] 以 BEL 或 ST 结束
// eslint-disable-next-line no-control-regex
const OSC133 = /\x1b\]133;([A-D])(?:;([^\x07\x1b]*))?(?:\x07|\x1b\\)/g;
// 转义序列（含 CSI 的 <>=? 参数、OSC、字符集、keypad）
// eslint-disable-next-line no-control-regex
const ESC_SEQ = /\x1b\[[0-9;?<>=]*[a-zA-Z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>]/g;
// 输出清洗：转义序列 + 其它控制字符
const ANSI = new RegExp(ESC_SEQ.source + '|[\\x00-\\x08\\x0b-\\x1f\\x7f]', 'g');

const cleanIn = (s: string): string => s.replace(ESC_SEQ, '');

// 二进制/非文本输出检测：agent 按 UTF-8 解码 ttyd 输出，二进制会产生大量替换字符 (�)。
// 彩色文本含转义序列但不产生 �，不会误判。
function looksBinary(s: string): boolean {
  if (s.length < 16) return false;
  let repl = 0;
  const n = Math.min(s.length, 8000);
  for (let i = 0; i < n; i++) if (s.charCodeAt(i) === 0xfffd) repl++;
  return repl / n > 0.1;
}

// 输出记录：文本清洗转义序列后存；二进制则存占位，不塞乱码。
function summarizeOutput(raw: string): string {
  if (looksBinary(raw)) return `[二进制/非文本输出，约 ${raw.length} 字符，未记录]`;
  return raw.replace(ANSI, '').slice(0, 20000);
}

export interface CmdLogger {
  onInput(d: string): void;
  onOutput(d: string): void;
  onExit(): void;
}

export function createCmdLogger(emit: (r: CommandRecord) => void): CmdLogger {
  let osc = false; // 一旦见到 OSC 133 就切精确模式
  let phase: 'idle' | 'prompt' | 'command' | 'output' = 'idle';
  let cmdBuf = '';
  let outBuf = '';
  let ts = 0;

  // 回退模式状态
  let line = '';
  let fb: { input: string; output: string; ts: number } | null = null;

  const finalize = (exitCode?: number) => {
    const input = cmdBuf.replace(ANSI, '').trim();
    const output = summarizeOutput(outBuf);
    if (input || output.trim()) emit({ input, output, ts: ts || Date.now(), exitCode });
    cmdBuf = '';
    outBuf = '';
  };
  const fbFlush = () => {
    if (fb && (fb.input.trim() || fb.output.trim())) {
      emit({ input: fb.input, output: summarizeOutput(fb.output), ts: fb.ts });
    }
    fb = null;
  };

  return {
    onOutput(d: string): void {
      OSC133.lastIndex = 0;
      let last = 0;
      let m: RegExpExecArray | null;
      let matched = false;
      while ((m = OSC133.exec(d))) {
        matched = true;
        osc = true;
        const seg = d.slice(last, m.index);
        if (phase === 'command') cmdBuf += seg;
        else if (phase === 'output') outBuf += seg;
        last = OSC133.lastIndex;
        switch (m[1]) {
          case 'A':
            phase = 'prompt';
            break;
          case 'B':
            phase = 'command';
            cmdBuf = '';
            ts = Date.now();
            break;
          case 'C':
            phase = 'output';
            outBuf = '';
            break;
          case 'D':
            finalize(m[2] ? Number.parseInt(m[2], 10) : undefined);
            phase = 'prompt';
            break;
        }
      }
      const rest = d.slice(last);
      if (phase === 'command') cmdBuf += rest;
      else if (phase === 'output') outBuf += rest;
      if (!osc && !matched && fb) fb.output += d;
    },

    onInput(d: string): void {
      if (osc) return; // 精确模式的命令文本取自回显输出(B..C)，不看输入
      for (const ch of cleanIn(d)) {
        if (ch === '\r' || ch === '\n') {
          fbFlush();
          fb = { input: line, output: '', ts: Date.now() };
          line = '';
        } else if (ch === '\x7f' || ch === '\b') line = line.slice(0, -1);
        else if (ch >= ' ') line += ch;
      }
    },

    onExit(): void {
      if (osc) finalize();
      else fbFlush();
    },
  };
}
