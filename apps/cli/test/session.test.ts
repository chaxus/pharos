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

const tick = () => new Promise((r) => setTimeout(r, 10));
/** 等到第 n 轮真的开跑(轮次是串行的,要等前一轮收尾)。 */
async function waitForTurn(n: number): Promise<FakeTurn> {
  for (let i = 0; i < 200 && turns.length < n; i++) await tick();
  expect(turns.length).toBeGreaterThanOrEqual(n);
  return turns[n - 1]!;
}

function makeHost(events: SessionEvent[]) {
  return new SessionHost({ sessionId: 's1', cwd: '/tmp', emit: (e) => events.push(e) });
}

beforeEach(() => {
  turns.length = 0;
});

/**
 * 远程与本机的一致性。
 *
 * 配置只有一份——这台机器自己的 claude 配置。任何一个"帮忙"传进去的选项都会覆盖它,
 * 而且**错了不会报错**:界面照常、任务照跑,只是 memory 不写了、deny 规则失效了、
 * 系统提示少了一截。所以把"传什么"和"绝不传什么"都钉死。
 */
describe('远程 = 本机', () => {
  it('用 claude CLI 的系统提示词预设,而不是 SDK 省略时那份更小的', async () => {
    const host = makeHost([]);
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect(t.options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
    t.finish();
  });

  it('**一个权限相关的选项都不传** —— 权限只由本机 claude 配置决定', async () => {
    const host = makeHost([]);
    host.enqueue('go');
    const t = await waitForTurn(1);
    // settingSources: 传了会切断 CLAUDE.md / MCP / 权限规则
    // allowedTools:   传了会在 canUseTool 之前直接放行,盖掉本机 deny 规则
    // permissionMode: 传了就是替这台机器做决定
    for (const key of ['settingSources', 'allowedTools', 'permissionMode', 'allowDangerouslySkipPermissions']) {
      expect(key in t.options).toBe(false);
    }
    t.finish();
  });

  it('只传该传的:cwd、resume、系统提示词、canUseTool', async () => {
    const host = makeHost([]);
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect(Object.keys(t.options).toSorted()).toEqual(['canUseTool', 'cwd', 'resume', 'systemPrompt']);
    t.finish();
  });
});

/**
 * 派活参数 vs 配置。
 *
 * env/model 和上面那三个禁传项**性质不同**:那三个是这台机器已经拥有的**配置**,
 * agents 一旦传就是替用户做决定;env/model 是**派活参数**——本机自己就能
 * `ANTHROPIC_BASE_URL=… claude` 跑一次、用 `/model` 切一次,手机能做同样的事才叫
 * "远程 = 本机"。所以两边都要钉死:不选 profile 时**一个字节都不能多**。
 */
describe('provider profile', () => {
  it('不选 profile 时,选项和从前完全一致', async () => {
    const host = new SessionHost({ sessionId: 's1', cwd: '/tmp', emit: () => {} });
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect(Object.keys(t.options).toSorted()).toEqual(['canUseTool', 'cwd', 'resume', 'systemPrompt']);
    expect('env' in t.options).toBe(false);
    expect('model' in t.options).toBe(false);
    t.finish();
  });

  it('选了 profile 才多出 env 和 model,且仅此两项', async () => {
    const host = new SessionHost({
      sessionId: 's1',
      cwd: '/tmp',
      emit: () => {},
      env: { ANTHROPIC_BASE_URL: 'https://example.invalid/anthropic' },
      model: 'claude-sonnet-5',
    });
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect(Object.keys(t.options).toSorted()).toEqual(['canUseTool', 'cwd', 'env', 'model', 'resume', 'systemPrompt']);
    expect(t.options.model).toBe('claude-sonnet-5');
    t.finish();
  });

  it('env 是**合并**进 process.env,不是替换 —— 替换会剥掉 PATH,子进程起不来', async () => {
    process.env.AGENTS_TEST_MARKER = 'inherited';
    const host = new SessionHost({
      sessionId: 's1',
      cwd: '/tmp',
      emit: () => {},
      env: { ANTHROPIC_BASE_URL: 'https://example.invalid/anthropic' },
    });
    host.enqueue('go');
    const t = await waitForTurn(1);
    const env = t.options.env as Record<string, string>;
    expect(env.ANTHROPIC_BASE_URL).toBe('https://example.invalid/anthropic');
    expect(env.AGENTS_TEST_MARKER).toBe('inherited');
    expect(env.PATH).toBeTruthy();
    delete process.env.AGENTS_TEST_MARKER;
    t.finish();
  });

  /**
   * SDK 按"请求时用的模型名"查 Anthropic 价目表,不知道是谁应答的。
   * 实测 DeepSeek 兼容端点:一句 PONG 报 $0.1466,实际约 $0.013,还把用量记在
   * `claude-opus-4-8` 名下(真正干活的是 deepseek-v4-pro)。
   * **错的数字会被采信,缺的数字会被追问** —— 所以宁可不报。token 数是准的,照常报。
   */
  const resultMsg = {
    type: 'result',
    subtype: 'success',
    result: 'done',
    total_cost_usd: 0.1466,
    modelUsage: { 'claude-opus-4-8': { inputTokens: 28867, outputTokens: 15, costUSD: 0.1466 } },
  };

  it('**profile 会话不报花费**,但 token 照常报', async () => {
    const events: SessionEvent[] = [];
    const host = new SessionHost({
      sessionId: 's1',
      cwd: '/tmp',
      emit: (e) => events.push(e),
      env: { ANTHROPIC_BASE_URL: 'https://example.invalid/anthropic' },
    });
    host.enqueue('go');
    const t = await waitForTurn(1);
    t.emit(resultMsg);
    t.finish();
    await tick();

    const result = events.find((e) => e.kind === 'result');
    expect(result?.kind === 'result' && 'costUsd' in result).toBe(false);
    const usage = events.find((e) => e.kind === 'usage');
    if (usage?.kind !== 'usage') throw new Error('没收到 usage 事件');
    expect(usage.usage[0]?.inputTokens).toBe(28867);
    expect('costUsd' in usage.usage[0]!).toBe(false);
  });

  it('没有 profile 时花费照常上报 —— 订阅那条路一个字节都没变', async () => {
    const events: SessionEvent[] = [];
    const host = new SessionHost({ sessionId: 's1', cwd: '/tmp', emit: (e) => events.push(e) });
    host.enqueue('go');
    const t = await waitForTurn(1);
    t.emit(resultMsg);
    t.finish();
    await tick();

    const result = events.find((e) => e.kind === 'result');
    expect(result?.kind === 'result' && result.costUsd).toBe(0.1466);
    const usage = events.find((e) => e.kind === 'usage');
    expect(usage?.kind === 'usage' && usage.usage[0]?.costUsd).toBe(0.1466);
  });

  it('只给 model 时不会凭空造出 env', async () => {
    const host = new SessionHost({ sessionId: 's1', cwd: '/tmp', emit: () => {}, model: 'claude-opus-5' });
    host.enqueue('go');
    const t = await waitForTurn(1);
    expect('env' in t.options).toBe(false);
    expect(t.options.model).toBe('claude-opus-5');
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

    // Non-gated: ordinary Bash still uses the binary permission card.
    const decision = t.askPermission('Bash', { command: 'ls /tmp' });
    await tick();

    const perm = events.find((e) => e.kind === 'permission');
    expect(perm?.kind === 'permission' && perm.req.summary).toBe('ls /tmp');
    if (perm?.kind !== 'permission') throw new Error('没有权限事件');

    host.decide(perm.req.requestId, true);
    expect((await decision).behavior).toBe('allow');
    expect(events.some((e) => e.kind === 'decision' && e.allow === true)).toBe(true);
    t.finish();
  });

  it('不可逆 Bash 走选择卡,选 A 放行并解锁本会话的 gate', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('go');
    const t = await waitForTurn(1);

    const decision = t.askPermission('Bash', { command: 'gh pr merge 12 --squash' });
    await tick();

    const card = events.find((e) => e.kind === 'choice');
    expect(card?.kind).toBe('choice');
    if (card?.kind !== 'choice') throw new Error('没有选择卡');
    host.answerChoice(card.req.choiceId, 'A: Allow once');
    expect((await decision).behavior).toBe('allow');
    expect(events.some((e) => e.kind === 'choiceAnswer' && !e.ignored)).toBe(true);
    t.finish();
  });

  it('不可逆 Bash 选 B 拒绝,且不发 permission 事件', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('go');
    const t = await waitForTurn(1);

    const decision = t.askPermission('Bash', { command: 'git push --force origin main' });
    await tick();

    const card = events.find((e) => e.kind === 'choice');
    expect(card?.kind).toBe('choice');
    if (card?.kind !== 'choice') throw new Error('没有选择卡');
    host.answerChoice(card.req.choiceId, 'B: Deny');
    expect((await decision).behavior).toBe('deny');
    expect(events.some((e) => e.kind === 'permission')).toBe(false);
    t.finish();
  });

  it('ALWAYS 门禁即使本会话已 override 也硬拒绝 (noop)', async () => {
    const events: SessionEvent[] = [];
    const host = makeHost(events);
    host.enqueue('go');
    const t = await waitForTurn(1);

    // Unlock approvable first.
    const unlock = t.askPermission('Bash', { command: 'gh pr merge 1 --squash' });
    await tick();
    const card = events.find((e) => e.kind === 'choice');
    if (card?.kind !== 'choice') throw new Error('没有选择卡');
    host.answerChoice(card.req.choiceId, 'A');
    expect((await unlock).behavior).toBe('allow');

    const secret = await t.askPermission('Bash', { command: 'gh secret set FOO' });
    expect(secret.behavior).toBe('deny');
    t.finish();
  });

  it('assisted 自治自动答业务卡,不答门禁卡', async () => {
    const events: SessionEvent[] = [];
    const host = new SessionHost({
      sessionId: 's-auto',
      cwd: '/tmp',
      emit: (e) => events.push(e),
      fleet: { autonomy: { level: 'assisted' }, judge: { enabled: true } },
    });
    const business = host.askChoice({
      question: 'Which next?',
      options: ['A: one', 'B: two'],
      recommendation: 'A: one',
    });
    await expect(business).resolves.toBe('A: one');
    expect(events.some((e) => e.kind === 'choiceAnswer' && e.answer === 'A: one')).toBe(true);

    const gateEvents: SessionEvent[] = [];
    const gateHost = new SessionHost({
      sessionId: 's-gate',
      cwd: '/tmp',
      emit: (e) => gateEvents.push(e),
      fleet: { autonomy: { level: 'autonomous' }, judge: { enabled: true } },
    });
    const pending = gateHost.askChoice({
      question: 'Allow?',
      summary: 'gh pr merge 1',
      options: ['A', 'B'],
      recommendation: 'B',
    });
    await tick();
    expect(gateEvents.some((e) => e.kind === 'choiceAnswer')).toBe(false);
    const gcard = gateEvents.find((e) => e.kind === 'choice');
    if (gcard?.kind !== 'choice') throw new Error('没有门禁卡');
    gateHost.answerChoice(gcard.req.choiceId, 'B');
    await expect(pending).resolves.toBe('B');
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
