/**
 * SessionHost 的生命周期与权限转发。
 *
 * Agent SDK 用假实现替换:这里要验的是**我们自己的**轮次编排逻辑
 * (排队、停止、权限挂起/超时),不是 SDK 行不行。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { SessionEvent } from '@alixex/agents-protocol';

/** 一次假的 SDK query:可控地产出消息、可被 interrupt。 */
interface FakeTurn {
  prompt: string;
  /** 传给 SDK 的选项,用来断言远程与本机的一致性。 */
  options: Record<string, unknown>;
  emit(msg: Record<string, unknown>): void;
  finish(): void;
  interrupted: boolean;
  /** 走一次 canUseTool,拿到放行与否。 */
  askPermission(tool: string, input: unknown): Promise<{ behavior: string }>;
}

const turns: FakeTurn[] = [];

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ prompt, options }: { prompt: string; options: Record<string, unknown> }) => {
    const queue: Record<string, unknown>[] = [];
    let notify: (() => void) | null = null;
    let done = false;
    const turn: FakeTurn = {
      prompt,
      options,
      interrupted: false,
      emit(msg) {
        queue.push(msg);
        notify?.();
      },
      finish() {
        done = true;
        notify?.();
      },
      askPermission: (tool, input) =>
        (options.canUseTool as (t: string, i: unknown) => Promise<{ behavior: string }>)(tool, input),
    };
    turns.push(turn);
    return {
      async interrupt() {
        turn.interrupted = true;
        turn.finish();
      },
      async *[Symbol.asyncIterator]() {
        for (;;) {
          while (queue.length) yield queue.shift()!;
          if (done) return;
          await new Promise<void>((r) => {
            notify = () => {
              notify = null;
              r();
            };
          });
        }
      },
    };
  },
}));

const { SessionHost } = await import('../src/session.ts');

const PERM = { mode: 'default' as const, allowDangerouslySkipPermissions: false, source: 'default' as const };
const tick = () => new Promise((r) => setTimeout(r, 10));
/** 等到第 n 轮真的开跑(轮次是串行的,要等前一轮收尾)。 */
async function waitForTurn(n: number): Promise<FakeTurn> {
  for (let i = 0; i < 200 && turns.length < n; i++) await tick();
  expect(turns.length).toBeGreaterThanOrEqual(n);
  return turns[n - 1]!;
}

function makeHost(events: SessionEvent[], extra: Record<string, unknown> = {}) {
  return new SessionHost({
    sessionId: 's1',
    cwd: '/tmp',
    perm: PERM,
    emit: (e) => events.push(e),
    ...extra,
  });
}

beforeEach(() => {
  turns.length = 0;
});

/**
 * 远程与本机的一致性。
 *
 * 这三条错了**都不会报错**:界面照常、任务照跑,只是这台机器的配置被悄悄绕开了——
 * memory 不写了、deny 规则失效了、系统提示少了一截。所以钉死在测试里。
 */
describe('远程 = 本机', () => {
  it('用 claude CLI 的系统提示词预设,而不是 SDK 省略时那份更小的', async () => {
    const host = makeHost([]);
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect(t.options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
    t.finish();
  });

  it('不传 settingSources —— 传了会切断 CLAUDE.md / MCP / 权限规则', async () => {
    const host = makeHost([]);
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect('settingSources' in t.options).toBe(false);
    t.finish();
  });

  it('没配 allowedTools 时**根本不传这个选项** —— 传了会盖掉本机的 deny 规则', async () => {
    const host = makeHost([]);
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect('allowedTools' in t.options).toBe(false);
    t.finish();
  });

  it('显式配了 allowedTools 才透传', async () => {
    const host = makeHost([], { allowedTools: ['Read'] });
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect(t.options.allowedTools).toEqual(['Read']);
    t.finish();
  });

  it('权限模式按解析结果透传', async () => {
    const host = makeHost([]);
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect(t.options.permissionMode).toBe('default');
    t.finish();
  });
});

describe('轮次编排', () => {
  it('消息串行执行:上一轮没完,下一轮不开始', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('第一条');
    host.enqueue('第二条');
    const t1 = await waitForTurn(1);
    await tick();
    expect(turns.length).toBe(1); // 第二轮还在排队

    t1.finish();
    const t2 = await waitForTurn(2);
    expect(t2.prompt).toBe('第二条');
    t2.finish();
  });

  it('文本与工具调用被转成会话事件', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('go');
    const t = await waitForTurn(1);
    t.emit({ type: 'assistant', message: { content: [{ type: 'text', text: '好的' }] } });
    t.emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } });
    t.finish();
    await tick();

    expect(events.some((e) => e.kind === 'text' && e.text === '好的')).toBe(true);
    expect(events.some((e) => e.kind === 'tool' && e.tool === 'Bash' && e.summary === 'ls')).toBe(true);
  });
});

describe('停止与恢复', () => {
  it('**停止之后再发消息仍然能跑** —— 回归:曾经 stopped 永久置真,后续消息全被吞、界面卡在"运行中"', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('第一条');
    const t1 = await waitForTurn(1);

    await host.stop();
    expect(t1.interrupted).toBe(true);
    expect(events.some((e) => e.kind === 'status' && e.status === 'interrupted')).toBe(true);

    host.enqueue('停止之后的新消息');
    const t2 = await waitForTurn(2);
    expect(t2.prompt).toBe('停止之后的新消息');
    t2.emit({ type: 'assistant', message: { content: [{ type: 'text', text: '还活着' }] } });
    t2.finish();
    await tick();
    expect(events.some((e) => e.kind === 'text' && e.text === '还活着')).toBe(true);
  });

  it('停止会作废当时还排在队里的轮次', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('跑着的');
    host.enqueue('排队的');
    const t1 = await waitForTurn(1);

    await host.stop();
    t1.finish();
    await tick();
    await tick();

    // 排队那条不该真的去跑
    expect(turns.length).toBe(1);
  });

  it('被打断导致的异常不报成 error 事件', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('x');
    await waitForTurn(1);
    await host.stop();
    await tick();
    expect(events.some((e) => e.kind === 'status' && e.status === 'error')).toBe(false);
  });
});

describe('权限转发', () => {
  it('工具请求挂起并上报,网页批准后放行', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('go');
    const t = await waitForTurn(1);

    const decision = t.askPermission('Bash', { command: 'rm -rf /' });
    await tick();

    const perm = events.find((e) => e.kind === 'permission');
    expect(perm?.kind === 'permission' && perm.req.summary).toBe('rm -rf /');
    if (perm?.kind !== 'permission') throw new Error('没有权限事件');

    host.decide(perm.req.requestId, true);
    expect((await decision).behavior).toBe('allow');
    expect(events.some((e) => e.kind === 'decision' && e.allow === true)).toBe(true);
    t.finish();
  });

  it('拒绝时把拒绝理由回给 SDK', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('go');
    const t = await waitForTurn(1);
    const decision = t.askPermission('Write', { file_path: '/etc/passwd' });
    await tick();

    const perm = events.find((e) => e.kind === 'permission');
    if (perm?.kind !== 'permission') throw new Error('没有权限事件');
    host.decide(perm.req.requestId, false);
    expect((await decision).behavior).toBe('deny');
    t.finish();
  });

  it('**停止时把挂起的权限按拒绝落地** —— 否则那一轮永远悬着', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('go');
    const t = await waitForTurn(1);
    const decision = t.askPermission('Bash', { command: 'sleep 999' });
    await tick();

    await host.stop();
    expect((await decision).behavior).toBe('deny');
  });

  it('无人处理的权限请求会超时自动拒绝', async () => {
    vi.useFakeTimers();
    try {
      const events: SessionEvent[] = [];
      const host = makeHost(events);
      host.enqueue('go');
      await vi.advanceTimersByTimeAsync(20);
      const t = turns[0]!;
      const decision = t.askPermission('Bash', { command: 'x' });
      await vi.advanceTimersByTimeAsync(20);

      // 超时窗口是 30 分钟
      await vi.advanceTimersByTimeAsync(31 * 60_000);
      expect((await decision).behavior).toBe('deny');
    } finally {
      vi.useRealTimers();
    }
  });
});
