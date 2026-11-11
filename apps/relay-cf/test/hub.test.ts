/**
 * Hub(Durable Object)的存储与路由行为。
 *
 * 重点覆盖那些**失效时是静默的**逻辑:历史超上限会丢帧、事件表无限增长、
 * 设备抖动被误判掉线——这些线上出问题时都没有报错,只有"页面空白"或"状态不对"。
 */
import { SELF, env, runInDurableObject, runDurableObjectAlarm } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import type { Hub } from '../src/hub.ts';
import type { SessionEvent, RelayToWebCtl, CliToRelay } from '@alixex/agents-protocol';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';
const hub = () => env.HUB.getByName('hub');

/** 清空所有表,让每条用例从干净状态开始。 */
beforeEach(async () => {
  await runInDurableObject(hub(), async (_i: Hub, state) => {
    for (const t of ['events', 'sessions', 'devices', 'push_subscriptions', 'task_leases', 'budget_day']) {
      try {
        state.storage.sql.exec(`DELETE FROM ${t}`);
      } catch {
        /* table may not exist on older test DBs before first Hub construct */
      }
    }
  });
});

/** 直接往 DO 里灌事件,绕过 WS(测存储行为时不关心传输)。 */
async function seedEvents(sessionId: string, events: SessionEvent[], deviceId = 'dev-1'): Promise<void> {
  await runInDurableObject(hub(), async (instance: Hub, state) => {
    state.storage.sql.exec(
      `INSERT INTO sessions (session_id, device_id, cwd, title, status, updated_at, pending)
       VALUES (?, ?, '/tmp', 't', 'running', ?, NULL) ON CONFLICT(session_id) DO NOTHING`,
      sessionId,
      deviceId,
      Date.now(),
    );
    // 走真实的 recordEvent 才能覆盖裁剪/截断逻辑
    const rec = (instance as unknown as { recordEvent: (d: string, s: string, c: string, e: SessionEvent) => void })
      .recordEvent;
    for (const e of events) rec.call(instance, deviceId, sessionId, '/tmp', e);
  });
}

const textEvent = (text: string): SessionEvent => ({ kind: 'text', text, ts: Date.now() });

/** 开一条已鉴权的网页 WS,收集收到的帧。 */
async function openWebSocket(): Promise<{ ws: WebSocket; frames: RelayToWebCtl[] }> {
  const login = await SELF.fetch(`${ORIGIN}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: KEY }),
  });
  const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
  const r = await SELF.fetch(`${ORIGIN}/ws?role=web`, { headers: { Upgrade: 'websocket', Cookie: cookie } });
  const ws = r.webSocket!;
  const frames: RelayToWebCtl[] = [];
  ws.addEventListener('message', (e) => {
    frames.push(JSON.parse(e.data as string) as RelayToWebCtl);
  });
  ws.accept();
  return { ws, frames };
}

const settle = () => new Promise((r) => setTimeout(r, 50));

/** Poll until a frame matching `pred` arrives, or fail after `ms`. Beats a fixed sleep under load. */
async function waitFor<T>(frames: T[], pred: (f: T) => boolean, ms = 2000): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const hit = frames.find(pred);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('frame did not arrive in time');
}

describe('会话历史', () => {
  it('事件按 seq 落库并能原样回放', async () => {
    await seedEvents('s1', [textEvent('第一条'), textEvent('第二条'), textEvent('第三条')]);
    const { ws, frames } = await openWebSocket();
    ws.send(JSON.stringify({ t: 'sess.load', sessionId: 's1' }));
    await settle();

    const hist = frames.find((f) => f.t === 'sess.history');
    expect(hist).toBeTruthy();
    if (hist?.t !== 'sess.history') throw new Error('unreachable');
    expect(hist.events.map((e) => (e.kind === 'text' ? e.text : ''))).toEqual(['第一条', '第二条', '第三条']);
    expect(hist.truncated).toBeFalsy();
    ws.close();
  });

  it('**历史超字节预算时截断并标 truncated** —— 否则超 1 MiB 单帧会被静默丢弃,页面一片空白', async () => {
    // 每条 ~10KB,120 条 ≈ 1.2MB,必然超过 700KB 预算
    const big = 'x'.repeat(10_000);
    await seedEvents(
      's2',
      Array.from({ length: 120 }, (_, i) => textEvent(`${i}:${big}`)),
    );

    const { ws, frames } = await openWebSocket();
    ws.send(JSON.stringify({ t: 'sess.load', sessionId: 's2' }));
    await settle();

    const hist = frames.find((f) => f.t === 'sess.history');
    if (hist?.t !== 'sess.history') throw new Error('没收到 sess.history');
    expect(hist.truncated).toBe(true);
    expect(hist.events.length).toBeLessThan(120);
    expect(hist.events.length).toBeGreaterThan(0);
    // 整帧必须留在 1 MiB 以内,否则等于没修
    expect(JSON.stringify(hist).length).toBeLessThan(1024 * 1024);
    ws.close();
  });

  it('截断时保留的是**最新**的一段(人要看的是刚发生的事)', async () => {
    const big = 'y'.repeat(10_000);
    await seedEvents(
      's3',
      Array.from({ length: 120 }, (_, i) => textEvent(`idx${i}:${big}`)),
    );
    const { ws, frames } = await openWebSocket();
    ws.send(JSON.stringify({ t: 'sess.load', sessionId: 's3' }));
    await settle();

    const hist = frames.find((f) => f.t === 'sess.history');
    if (hist?.t !== 'sess.history') throw new Error('没收到 sess.history');
    const last = hist.events.at(-1);
    expect(last?.kind === 'text' && last.text.startsWith('idx119:')).toBe(true);
    ws.close();
  });

  it('单条超长事件落库前被截断', async () => {
    await seedEvents('s4', [textEvent('z'.repeat(50_000))]);
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      const row = state.storage.sql.exec<{ json: string }>(`SELECT json FROM events WHERE session_id = 's4'`).one();
      const e = JSON.parse(row.json) as SessionEvent;
      expect(e.kind).toBe('text');
      if (e.kind === 'text') {
        expect(e.text.length).toBeLessThan(50_000);
        expect(e.text).toContain('truncated');
      }
    });
  });

  it('事件表按会话滚动裁剪,不会无限增长', async () => {
    await seedEvents(
      's5',
      Array.from({ length: 1600 }, (_, i) => textEvent(`e${i}`)),
    );
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      const n = state.storage.sql
        .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM events WHERE session_id = 's5'`)
        .one().n;
      expect(n).toBeLessThanOrEqual(1500);
      // 留下的应该是最新那批
      const maxSeq = state.storage.sql
        .exec<{ m: number }>(`SELECT MAX(seq) AS m FROM events WHERE session_id = 's5'`)
        .one().m;
      expect(maxSeq).toBe(1599);
    });
  });
});

/**
 * 行读写是 DO 最稀缺的额度,而这两处优化**失效时都是静默的**:
 * 节流没生效只是账单变贵,增量丢了则是看板状态卡住。所以都要钉死。
 */
describe('写入与读取节流', () => {
  /** updated_at 的当前值,用来判断"到底写没写"。 */
  const readUpdatedAt = async (id: string): Promise<number> => {
    let v = 0;
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      v = state.storage.sql
        .exec<{ updated_at: number }>(`SELECT updated_at FROM sessions WHERE session_id = ?`, id)
        .one().updated_at;
    });
    return v;
  };

  it('**状态没变的事件不再每条都写 updated_at** —— 这曾占掉约三分之一的写入预算', async () => {
    await seedEvents('s-touch', [textEvent('first')]);
    const first = await readUpdatedAt('s-touch');
    expect(first).toBeGreaterThan(0);

    // 节流窗口是 10s,所以紧接着的事件不该再落一次写
    await settle();
    await seedEvents('s-touch', [textEvent('second'), textEvent('third')]);
    expect(await readUpdatedAt('s-touch')).toBe(first);
  });

  it('节流只挡写入,事件本身照常入库 —— 别把省钱做成丢数据', async () => {
    await seedEvents('s-keep', [textEvent('a'), textEvent('b'), textEvent('c')]);
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      const n = state.storage.sql
        .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM events WHERE session_id = 's-keep'`)
        .one().n;
      expect(n).toBe(3);
    });
  });

  it('**改状态的事件仍然立刻落库** —— 否则看板会停在旧状态', async () => {
    await seedEvents('s-status', [textEvent('working'), { kind: 'status', status: 'waiting', ts: Date.now() }]);
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      const row = state.storage.sql
        .exec<{ status: string }>(`SELECT status FROM sessions WHERE session_id = 's-status'`)
        .one();
      expect(row.status).toBe('waiting');
    });
  });

  it('sessionSummary 单行读出的内容和 snapshot 里那条一致', async () => {
    await seedEvents('s-one', [textEvent('x'), { kind: 'status', status: 'done', ts: Date.now() }]);
    await runInDurableObject(hub(), async (instance: Hub, _state) => {
      const store = (instance as unknown as { store: { sessionSummary: (id: string) => unknown } }).store;
      const one = store.sessionSummary('s-one') as { sessionId: string; status: string } | null;
      expect(one?.sessionId).toBe('s-one');
      expect(one?.status).toBe('done');
      expect(store.sessionSummary('does-not-exist')).toBeNull();
    });
  });
});

describe('状态变化推增量', () => {
  it('**状态变化发 sess.update 而不是整份 snapshot** —— 每次重读 50 行是最大的读取来源', async () => {
    const { ws, frames } = await openWebSocket();
    await settle();
    frames.length = 0; // 丢掉连接时那份 snapshot

    await seedEvents('s-delta', [{ kind: 'status', status: 'waiting', ts: Date.now() }]);
    await settle();

    const update = frames.find((f) => f.t === 'sess.update');
    if (update?.t !== 'sess.update') throw new Error('没收到 sess.update');
    expect(update.session.sessionId).toBe('s-delta');
    expect(update.session.status).toBe('waiting');
    expect(update.deviceId).toBe('dev-1');
    // 关键:这一路不应再广播全量快照
    expect(frames.some((f) => f.t === 'snapshot')).toBe(false);
    ws.close();
  });

  it('不改状态的事件不发 sess.update,只发 sess.event', async () => {
    const { ws, frames } = await openWebSocket();
    await settle();
    frames.length = 0;

    await seedEvents('s-plain', [textEvent('just text')]);
    await settle();

    expect(frames.some((f) => f.t === 'sess.event')).toBe(true);
    expect(frames.some((f) => f.t === 'sess.update')).toBe(false);
    ws.close();
  });

  it('设备上下线仍然广播全量 snapshot —— 那时确实有多行变了', async () => {
    const { ws, frames } = await openWebSocket();
    await settle();
    frames.length = 0;

    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-snap`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    cli.webSocket!.accept();
    await settle();

    expect(frames.some((f) => f.t === 'snapshot')).toBe(true);
    ws.close();
    cli.webSocket!.close();
  });
});

describe('设备在线状态', () => {
  it('CLI 连上后设备出现在快照里且在线', async () => {
    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-a&name=Mac`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    cli.webSocket!.accept();
    cli.webSocket!.send(JSON.stringify({ t: 'cli.hello', name: 'Mac', projects: ['/p'], v: 1 } satisfies CliToRelay));
    await settle();

    const { ws, frames } = await openWebSocket();
    await settle();
    const snap = frames.find((f) => f.t === 'snapshot');
    if (snap?.t !== 'snapshot') throw new Error('没收到 snapshot');
    const dev = snap.devices.find((d) => d.id === 'dev-a');
    expect(dev?.online).toBe(true);
    expect(dev?.projects).toEqual(['/p']);
    // 老设备不发 profiles,中转要当作"没有"而不是崩掉
    expect(dev?.profiles).toEqual([]);
    ws.close();
    cli.webSocket!.close();
  });

  it('设备自报的 provider profile 出现在快照里(只有名字和标签)', async () => {
    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-prof&name=Mac`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    cli.webSocket!.accept();
    cli.webSocket!.send(
      JSON.stringify({
        t: 'cli.hello',
        name: 'Mac',
        projects: [],
        profiles: [{ name: 'deepseek', label: 'DeepSeek V4 Flash' }],
        v: 1,
      } satisfies CliToRelay),
    );
    await settle();

    const { ws, frames } = await openWebSocket();
    await settle();
    const snap = frames.find((f) => f.t === 'snapshot');
    if (snap?.t !== 'snapshot') throw new Error('没收到 snapshot');
    const dev = snap.devices.find((d) => d.id === 'dev-prof');
    expect(dev?.profiles).toEqual([{ name: 'deepseek', label: 'DeepSeek V4 Flash' }]);
    ws.close();
    cli.webSocket!.close();
  });

  it('**派活时的 profile 原样转给设备** —— 中转只搬名字,不碰密钥', async () => {
    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-route`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    cli.webSocket!.accept();
    const toCli: Record<string, unknown>[] = [];
    cli.webSocket!.addEventListener('message', (e) => toCli.push(JSON.parse(e.data as string)));
    await settle();

    const { ws } = await openWebSocket();
    ws.send(
      JSON.stringify({
        t: 'task.new',
        sessionId: 's-prof',
        deviceId: 'dev-route',
        cwd: '/p',
        prompt: 'go',
        harness: 'claude',
        profile: 'deepseek',
      }),
    );
    await settle();

    const dispatched = toCli.find((m) => m.t === 'task.new');
    expect(dispatched?.profile).toBe('deepseek');
    ws.close();
    cli.webSocket!.close();
  });

  it('不选 profile 时,转给设备的消息里根本没有这个字段', async () => {
    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-noprof`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    cli.webSocket!.accept();
    const toCli: Record<string, unknown>[] = [];
    cli.webSocket!.addEventListener('message', (e) => toCli.push(JSON.parse(e.data as string)));
    await settle();

    const { ws } = await openWebSocket();
    ws.send(
      JSON.stringify({
        t: 'task.new',
        sessionId: 's-noprof',
        deviceId: 'dev-noprof',
        cwd: '/p',
        prompt: 'go',
        harness: 'claude',
      }),
    );
    await settle();

    const dispatched = toCli.find((m) => m.t === 'task.new');
    expect(dispatched).toBeTruthy();
    expect(dispatched?.harness).toBe('claude');
    expect('profile' in dispatched!).toBe(false);
    ws.close();
    cli.webSocket!.close();
  });

  it('**掉线先进宽限期,不立刻把会话判死** —— 网络抖动时会话还在设备上跑着', async () => {
    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-b`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    cli.webSocket!.accept();
    await settle();
    await seedEvents('s-live', [textEvent('running')], 'dev-b');

    cli.webSocket!.close();
    await settle();

    // 宽限期内:会话仍是 running,只是记了 disconnected_at
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      const s = state.storage.sql
        .exec<{ status: string }>(`SELECT status FROM sessions WHERE session_id = 's-live'`)
        .one();
      expect(s.status).toBe('running');
      const d = state.storage.sql
        .exec<{ disconnected_at: number | null }>(`SELECT disconnected_at FROM devices WHERE id = 'dev-b'`)
        .one();
      expect(d.disconnected_at).not.toBeNull();
    });
  });

  it('宽限期过后 alarm 才把仍在跑的会话标 error', async () => {
    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-c`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    cli.webSocket!.accept();
    await settle();
    await seedEvents('s-dead', [textEvent('running')], 'dev-c');
    cli.webSocket!.close();
    await settle();

    // 把掉线时间往前拨到宽限期之外,再触发 alarm
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      state.storage.sql.exec(`UPDATE devices SET disconnected_at = ? WHERE id = 'dev-c'`, Date.now() - 120_000);
    });
    await runDurableObjectAlarm(hub());

    await runInDurableObject(hub(), async (_i: Hub, state) => {
      const s = state.storage.sql
        .exec<{ status: string }>(`SELECT status FROM sessions WHERE session_id = 's-dead'`)
        .one();
      expect(s.status).toBe('error');
    });
  });
});

describe('派活路由', () => {
  it('设备不在线时派活回 error 而不是静默丢弃', async () => {
    const { ws, frames } = await openWebSocket();
    ws.send(
      JSON.stringify({
        t: 'task.new',
        sessionId: 'x1',
        deviceId: 'nobody',
        cwd: '/tmp',
        prompt: 'hi',
        harness: 'claude',
      }),
    );
    await settle();
    expect(frames.some((f) => f.t === 'error')).toBe(true);
    ws.close();
  });

  it('未选 agent 时派活回 error，不转发给设备', async () => {
    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-noh`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    const got: unknown[] = [];
    cli.webSocket!.addEventListener('message', (e) => {
      got.push(JSON.parse(e.data as string));
    });
    cli.webSocket!.accept();
    await settle();

    const { ws, frames } = await openWebSocket();
    ws.send(JSON.stringify({ t: 'task.new', sessionId: 'x-noh', deviceId: 'dev-noh', cwd: '/tmp', prompt: 'hi' }));
    await settle();

    expect(frames.some((f) => f.t === 'error')).toBe(true);
    expect(got.some((m) => (m as { t?: string }).t === 'task.new')).toBe(false);
    ws.close();
    cli.webSocket!.close();
  });

  it('派活会转发给对应设备并落一条 user 事件', async () => {
    const cli = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=dev-d`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    const got: unknown[] = [];
    cli.webSocket!.addEventListener('message', (e) => {
      got.push(JSON.parse(e.data as string));
    });
    cli.webSocket!.accept();
    await settle();

    const { ws } = await openWebSocket();
    ws.send(
      JSON.stringify({
        t: 'task.new',
        sessionId: 'x2',
        deviceId: 'dev-d',
        cwd: '/tmp/p',
        prompt: '干活',
        harness: 'claude',
      }),
    );
    await settle();

    expect(got).toContainEqual({
      t: 'task.new',
      sessionId: 'x2',
      cwd: '/tmp/p',
      prompt: '干活',
      harness: 'claude',
    });
    await runInDurableObject(hub(), async (_i: Hub, state) => {
      const n = state.storage.sql
        .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM events WHERE session_id = 'x2'`)
        .one().n;
      expect(n).toBe(1);
    });
    ws.close();
    cli.webSocket!.close();
  });
});

describe('设备查询路由(日志 / token 统计)', () => {
  /** 开一条设备 WS 并收集它收到的帧。 */
  async function openCli(deviceId: string): Promise<{ ws: WebSocket; got: CliToRelay[] }> {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=${deviceId}`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    const ws = r.webSocket!;
    const got: CliToRelay[] = [];
    ws.addEventListener('message', (e) => {
      got.push(JSON.parse(e.data as string) as CliToRelay);
    });
    ws.accept();
    await settle();
    return { ws, got };
  }

  it('设备离线时立刻回 error,而不是让网页一直转圈', async () => {
    const { ws, frames } = await openWebSocket();
    ws.send(JSON.stringify({ t: 'dev.req', deviceId: 'nobody', reqId: 'r1', req: { k: 'usage.stats' } }));
    await settle();

    const res = frames.find((f) => f.t === 'dev.res');
    expect(res).toBeDefined();
    if (res?.t !== 'dev.res') throw new Error('wrong frame');
    expect(res.reqId).toBe('r1');
    expect(res.res).toEqual({ k: 'error', message: 'device offline' });
    ws.close();
  });

  it('请求转发给设备,回包按 reqId 送回发起的那个网页', async () => {
    const cli = await openCli('dev-q');
    const { ws, frames } = await openWebSocket();

    ws.send(JSON.stringify({ t: 'dev.req', deviceId: 'dev-q', reqId: 'r2', req: { k: 'log.index', limit: 5 } }));
    await settle();
    expect(cli.got).toContainEqual({ t: 'dev.req', reqId: 'r2', req: { k: 'log.index', limit: 5 } });

    const entries = [
      {
        id: 's',
        agent: 'claude',
        cwd: '/p',
        path: '/p/s.jsonl',
        bytes: 10,
        modifiedAt: 1,
        title: 't',
        viaAgents: false,
      },
    ];
    cli.ws.send(JSON.stringify({ t: 'dev.res', reqId: 'r2', res: { k: 'log.index', entries } }));
    const res = await waitFor(frames, (f) => f.t === 'dev.res');
    if (res.t !== 'dev.res') throw new Error('no reply reached the browser');
    expect(res.res).toEqual({ k: 'log.index', entries });
    ws.close();
    cli.ws.close();
  });

  it('回包只送给发起的网页,不广播给其他标签页', async () => {
    const cli = await openCli('dev-q2');
    const asker = await openWebSocket();
    const bystander = await openWebSocket();

    asker.ws.send(JSON.stringify({ t: 'dev.req', deviceId: 'dev-q2', reqId: 'r3', req: { k: 'usage.stats' } }));
    await settle();
    cli.ws.send(
      JSON.stringify({
        t: 'dev.res',
        reqId: 'r3',
        res: { k: 'usage.stats', rows: [], scannedSessions: 0, truncated: false },
      }),
    );
    await waitFor(asker.frames, (f) => f.t === 'dev.res');
    // 日志里可能有路径和 token 花费,不该发给没问过的连接。
    expect(bystander.frames.some((f) => f.t === 'dev.res')).toBe(false);
    asker.ws.close();
    bystander.ws.close();
    cli.ws.close();
  });

  it('未知 reqId 的回包被丢弃,不会打扰任何网页', async () => {
    const cli = await openCli('dev-q3');
    const { ws, frames } = await openWebSocket();
    cli.ws.send(JSON.stringify({ t: 'dev.res', reqId: 'never-asked', res: { k: 'log.index', entries: [] } }));
    await settle();
    expect(frames.some((f) => f.t === 'dev.res')).toBe(false);
    ws.close();
    cli.ws.close();
  });
});

describe('决策卡路由', () => {
  async function openCli(deviceId: string): Promise<{ ws: WebSocket; got: CliToRelay[] }> {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=${deviceId}`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    const ws = r.webSocket!;
    const got: CliToRelay[] = [];
    ws.addEventListener('message', (e) => {
      got.push(JSON.parse(e.data as string) as CliToRelay);
    });
    ws.accept();
    await settle();
    return { ws, got };
  }

  it('choice.answer 原样转给设备', async () => {
    const cli = await openCli('dev-choice');
    const { ws } = await openWebSocket();
    ws.send(
      JSON.stringify({
        t: 'choice.answer',
        deviceId: 'dev-choice',
        sessionId: 's-c',
        choiceId: 'c1',
        answer: 'A: Allow once',
      }),
    );
    await waitFor(cli.got, (f) => f.t === 'choice.answer');
    expect(cli.got).toContainEqual({
      t: 'choice.answer',
      sessionId: 's-c',
      choiceId: 'c1',
      answer: 'A: Allow once',
    });
    ws.close();
    cli.ws.close();
  });

  it('choice.ignore 原样转给设备', async () => {
    const cli = await openCli('dev-choice-i');
    const { ws } = await openWebSocket();
    ws.send(JSON.stringify({ t: 'choice.ignore', deviceId: 'dev-choice-i', sessionId: 's-c', choiceId: 'c2' }));
    await waitFor(cli.got, (f) => f.t === 'choice.ignore');
    expect(cli.got).toContainEqual({ t: 'choice.ignore', sessionId: 's-c', choiceId: 'c2' });
    ws.close();
    cli.ws.close();
  });
});

describe('task.stop 的失败要说出来', () => {
  /** 本块自己的设备连接:上面那个 openCli 是别的 describe 的局部函数。 */
  async function connectCli(deviceId: string): Promise<{ ws: WebSocket; got: CliToRelay[] }> {
    const r = await SELF.fetch(`${ORIGIN}/ws?role=cli&device=${deviceId}`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    const ws = r.webSocket!;
    const got: CliToRelay[] = [];
    ws.addEventListener('message', (e) => {
      got.push(JSON.parse(e.data as string) as CliToRelay);
    });
    ws.accept();
    await settle();
    return { ws, got };
  }

  // 这条是回归:`task.stop` 曾经是四条浏览器指令里唯一用裸 cliSocket 的,设备不在就静默丢弃。
  // 结果是点了 Stop 什么都不发生——既没有停下,也没有任何说明,状态栏永远停在"已发送"。
  it('设备离线时回一条 error,而不是静默丢弃', async () => {
    const { ws, frames } = await openWebSocket();

    ws.send(JSON.stringify({ t: 'task.stop', deviceId: 'dev-gone', sessionId: 's-gone' }));
    await settle();

    const err = frames.find((f) => f.t === 'error');
    expect(err).toBeDefined();
    if (err?.t !== 'error') throw new Error('wrong frame');
    expect(err.message).toContain('dev-gone');
    ws.close();
  });

  it('设备在线时照常转发', async () => {
    const cli = await connectCli('dev-stop');
    const { ws, frames } = await openWebSocket();

    ws.send(JSON.stringify({ t: 'task.stop', deviceId: 'dev-stop', sessionId: 's-1' }));
    await settle();

    expect(cli.got).toContainEqual({ t: 'task.stop', sessionId: 's-1' });
    expect(frames.find((f) => f.t === 'error')).toBeUndefined();
    ws.close();
  });
});
