/**
 * tether 网页应用 —— ranui/builder 响应式重构版 (约定同 apps/web/app.ts)。
 *
 * 视图分层：看板 (设备×会话) 常驻，会话/新任务/预览三个全屏层用 display 切换
 * (刻意不用 Show 卸载——层内元素要在挂载后接语音/自适应高度等命令式逻辑)。
 * 协议见 packages/protocol/src/control.ts;中转是 CF Worker + DO(src/hub.ts)。
 */
import { createRoot, signal, Div, View, For, Show } from 'ranui/builder';
import message from 'ranui/message';
import { ago, shortPath } from './lib/format.ts';
import { wireAutosize } from './lib/autosize.ts';
import { wireVoice, type VoiceError } from './lib/voice.ts';
import { t, speechLang, setLocale, currentLocale, LOCALES, type MsgKey } from './lib/i18n.ts';
import { matchCommands, type SlashCommand } from './lib/commands.ts';
import type {
  DeviceSummary,
  SessionSummary,
  SessionEvent,
  PermissionRequest,
  RelayToWebCtl,
  WebToRelayCtl,
} from '@alixex/tether-protocol';

/** 本仓库地址 (导航栏 GitHub 入口)。 */
const REPO_URL = 'https://github.com/chaxus/tether';

/**
 * 会话里的斜杠命令快捷键。Agent SDK 会把 prompt 里的 slash command 当命令处理
 * (实测 /usage /model 都能拿到真实输出),所以手机上不用打字也能查这些。
 * 想带参数 (如 `/model opus`) 在输入框里自己打即可。
 */
const SLASH_CHIPS = ['/usage', '/model', '/context', '/compact'] as const;

interface ActiveSess {
  sessionId: string;
  deviceId: string;
  cwd: string;
  title: string;
}

/** feed 里的一条 (k 单调递增作 For 的 key)。 */
interface FeedItem {
  k: number;
  ev: SessionEvent;
}

type WorkingMode = 'sent' | 'run' | 'perm' | 'offline' | null;

/** 状态 → 文案 key(实际文案见 lib/i18n.ts,随语言切换)。 */
const WORKING_KEY: Record<Exclude<WorkingMode, null>, MsgKey> = {
  sent: 'working.sent',
  run: 'working.run',
  perm: 'working.perm',
  offline: 'working.offline',
};

const STATUS_KEY: Record<string, MsgKey> = {
  running: 'status.running',
  waiting: 'status.waiting',
  done: 'status.done',
  error: 'status.error',
  interrupted: 'status.interrupted',
};

const statusText = (s: string): string => (STATUS_KEY[s] ? t(STATUS_KEY[s]) : s);
const toast = (key: MsgKey): void => message?.info(t(key));

export function mountApp(): void {
  const container = document.getElementById('app');
  if (!container) return;

  createRoot((dispose) => {
    // ── 状态 ──────────────────────────────────────────────────────────
    const [authed, setAuthed] = signal<boolean>(false);
    const [conn, setConn] = signal<boolean>(false);
    const [devices, setDevices] = signal<DeviceSummary[]>([]);
    const [sess, setSess] = signal<ActiveSess | null>(null);
    const [feed, setFeed] = signal<FeedItem[]>([]);
    const [decided, setDecided] = signal<Record<string, boolean>>({});
    const [working, setWorking] = signal<WorkingMode>(null);
    const [taskFor, setTaskFor] = signal<DeviceSummary | null>(null);
    const [previewFor, setPreviewFor] = signal<DeviceSummary | null>(null);
    /** tool_use_id → 工具输出;工具行按 id 取，所以结果晚到也能填进去。 */
    const [toolOutputs, setToolOutputs] = signal<Record<string, string>>({});
    /** `/` 命令补全：候选列表 + 当前高亮项。 */
    const [menu, setMenu] = signal<SlashCommand[]>([]);
    const [menuIdx, setMenuIdx] = signal<number>(0);
    /** 新任务里从下拉选中的目录(手填的优先级更高)。 */
    const [pickedCwd, setPickedCwd] = signal<string>('');
    let feedKey = 0;

    // ── WebSocket ─────────────────────────────────────────────────────
    let ws: WebSocket | null = null;
    let backoff = 1000;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

    function connect(): void {
      clearTimeout(reconnectTimer);
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const sock = new WebSocket(`${proto}://${location.host}/ws?role=web`);
      ws = sock;
      sock.onopen = () => {
        backoff = 1000;
        setConn(true);
        // 重连成功：清掉断线提示，重放历史找回真实状态
        const s = sess();
        if (s) {
          setWorking(null);
          send({ t: 'sess.load', sessionId: s.sessionId });
        }
      };
      sock.onmessage = (e) => {
        try {
          handle(JSON.parse(e.data as string) as RelayToWebCtl);
        } catch {
          /* 非 JSON 帧忽略 */
        }
      };
      sock.onclose = () => {
        setConn(false);
        if (sess()) setWorking('offline');
        reconnectTimer = setTimeout(connect, backoff);
        backoff = Math.min(backoff * 2, 15000);
      };
    }

    // 手机切后台浏览器会掐 WS;回到前台立刻重连，不等退避计时
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && ws && ws.readyState !== WebSocket.OPEN && ws.readyState !== WebSocket.CONNECTING) {
        backoff = 1000;
        connect();
      }
    });

    function send(msg: WebToRelayCtl): void {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
      else {
        toast('conn.reconnecting');
        if (sess()) setWorking('offline');
      }
    }

    function handle(msg: RelayToWebCtl): void {
      switch (msg.t) {
        case 'snapshot': {
          setDevices(msg.devices);
          // 会话页开着时，用快照里的权威状态校准状态条
          const cur = sess();
          if (cur) {
            const s = msg.devices.flatMap((d) => d.sessions).find((x) => x.sessionId === cur.sessionId);
            if (s) setWorking(s.status === 'running' ? 'run' : s.status === 'waiting' ? 'perm' : null);
          }
          break;
        }
        case 'sess.event':
          if (sess()?.sessionId === msg.sessionId) appendEvent(msg.event);
          break;
        case 'sess.history':
          if (sess()?.sessionId === msg.sessionId) {
            setFeed([]);
            setDecided({});
            // 历史被字节预算截断时明说，免得用户以为前面的消息丢了
            if (msg.truncated) {
              setFeed([{ k: feedKey++, ev: { kind: 'status', status: 'error', detail: t('feed.truncated'), ts: 0 } }]);
            }
            msg.events.forEach(appendEvent);
          }
          break;
        case 'error':
          message?.error(msg.message);
          break;
        case 'pong':
          break;
      }
    }

    // ── 会话事件 → feed ───────────────────────────────────────────────
    function appendEvent(ev: SessionEvent): void {
      // 状态条跟着事件走
      if (ev.kind === 'user' || ev.kind === 'tool') setWorking('run');
      else if (ev.kind === 'permission') setWorking('perm');
      else if (ev.kind === 'decision') setWorking('run');
      else if (ev.kind === 'result') setWorking(null);
      else if (ev.kind === 'status') setWorking(ev.status === 'running' ? 'run' : null);

      if (ev.kind === 'decision') {
        setDecided({ ...decided(), [ev.requestId]: ev.allow });
        return;
      }
      // 工具结果不占独立一行，填进对应调用行的折叠区 (见 feedItem 的 'tool' 分支)
      if (ev.kind === 'toolResult') {
        if (ev.id) {
          const text = ev.output.trim() || (ev.ok ? t('feed.toolNoOutput') : t('feed.toolFailed'));
          setToolOutputs({ ...toolOutputs(), [ev.id]: ev.ok ? text : `⚠ ${text}` });
        }
        return;
      }
      if (ev.kind === 'status' && ev.status !== 'error' && ev.status !== 'interrupted') return;
      setFeed([...feed(), { k: feedKey++, ev }]);
      queueMicrotask(scrollFeed);
    }

    function scrollFeed(): void {
      const el = document.getElementById('feed');
      if (el) el.scrollTop = el.scrollHeight;
    }

    // ── 动作 ──────────────────────────────────────────────────────────
    async function loginSubmit(key: string): Promise<void> {
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      if (r.status === 204) {
        setAuthed(true);
        connect();
      } else {
        message?.error(t('login.wrongKey'));
      }
    }

    function openSession(s: { sessionId: string; deviceId: string; cwd: string; title: string }): void {
      setSess(s);
      setFeed([]);
      setDecided({});
      setWorking(null);
      send({ t: 'sess.load', sessionId: s.sessionId });
    }

    function submitTask(): void {
      const dev = taskFor();
      if (!dev) return;
      const cwdInput = document.getElementById('task-cwd') as HTMLInputElement;
      const promptEl = document.getElementById('task-prompt') as HTMLTextAreaElement;
      // 手填优先于下拉选中
      const cwd = cwdInput.value.trim() || pickedCwd();
      const prompt = promptEl.value.trim();
      if (!cwd) return toast('task.needDir');
      if (!prompt) return toast('task.needPrompt');
      const sessionId = crypto.randomUUID();
      send({ t: 'task.new', sessionId, deviceId: dev.id, cwd, prompt });
      promptEl.value = '';
      setTaskFor(null);
      openSession({ sessionId, deviceId: dev.id, cwd, title: prompt.slice(0, 80) });
      setWorking('sent');
    }

    function sendMsg(): void {
      const cur = sess();
      const input = document.getElementById('msg-input') as HTMLTextAreaElement;
      const text = input.value.trim();
      if (!text || !cur) return;
      send({ t: 'task.msg', deviceId: cur.deviceId, sessionId: cur.sessionId, prompt: text });
      input.value = '';
      input.style.height = '';
      setMenu([]);
      setWorking('sent');
    }

    /** 斜杠命令直接发出去 (手机上少打一次字);要带参数就在输入框里自己写。 */
    function sendSlash(cmd: string): void {
      const cur = sess();
      if (!cur) return;
      send({ t: 'task.msg', deviceId: cur.deviceId, sessionId: cur.sessionId, prompt: cmd });
      setWorking('sent');
    }

    // ── 输入框的 `/` 命令补全 ──────────────────────────────────────────
    const msgEl = () => document.getElementById('msg-input') as HTMLTextAreaElement;

    /** 按当前输入刷新候选;输入不是以 / 开头就自动收起。 */
    function refreshMenu(): void {
      const list = matchCommands(msgEl().value);
      setMenu(list);
      setMenuIdx(0);
    }

    /** 选中一条：不带参数的直接发，带参数的补进输入框等用户接着打。 */
    function pickCommand(c: SlashCommand): void {
      const input = msgEl();
      setMenu([]);
      if (c.takesArg) {
        input.value = `${c.name} `;
        input.focus();
      } else {
        input.value = '';
        input.style.height = '';
        sendSlash(c.name);
      }
    }

    /** 菜单开着时接管上下键和回车;返回 true 表示这次按键已被消费。 */
    function menuKeydown(e: KeyboardEvent): boolean {
      const list = menu();
      if (!list.length) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setMenuIdx((menuIdx() + d + list.length) % list.length);
        return true;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const picked = list[menuIdx()];
        if (picked) pickCommand(picked);
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMenu([]);
        return true;
      }
      return false;
    }

    function decide(requestId: string, allow: boolean): void {
      const cur = sess();
      if (!cur) return;
      send({ t: 'perm.decision', deviceId: cur.deviceId, sessionId: cur.sessionId, requestId, allow });
      setDecided({ ...decided(), [requestId]: allow });
    }

    const deviceName = (id: string): string => devices().find((d) => d.id === id)?.name ?? id;
    const layerShown = (open: () => boolean) => () => (open() ? 'flex' : 'none');

    // ── 视图片段 ──────────────────────────────────────────────────────
    const sessRow = (s: SessionSummary) =>
      Div()
        .class('sess')
        .on('click', () => openSession(s))
        .children(
          Div().class(`st ${s.status}`),
          Div()
            .class('t')
            .children(
              Div()
                .class('title')
                .text(() => s.title || t('session.untitled')),
              Div()
                .class('sub')
                .text(() => `${statusText(s.status)} · ${shortPath(s.cwd)} · ${ago(s.updatedAt)}`),
            ),
          ...(s.status === 'waiting'
            ? [
                Div()
                  .class('badge')
                  .text(() => t('board.needApproval')),
              ]
            : []),
        );

    const deviceCard = (d: DeviceSummary) =>
      Div()
        .class('card')
        .children(
          Div()
            .class('card-hd')
            .children(
              Div().class(d.online ? 'dot on' : 'dot'),
              Div().class('name').text(d.name),
              Div().class('spacer'),
              View('r-button')
                .text(() => t('action.preview'))
                .on('click', () => setPreviewFor(d)),
              View('r-button')
                .attr('type', 'primary')
                .text(() => t('action.newTask'))
                .on('click', () => {
                  setTaskFor(d);
                  queueMicrotask(() => (document.getElementById('task-prompt') as HTMLTextAreaElement)?.focus());
                }),
            ),
          ...(d.sessions.length === 0
            ? [
                Div()
                  .class('empty')
                  .text(() => t('board.noSession')),
              ]
            : []),
          ...d.sessions.map((s) => sessRow(s)),
        );

    const permCard = (req: PermissionRequest) =>
      Div()
        .class(() => (decided()[req.requestId] === undefined ? 'ev perm' : 'ev perm decided'))
        .children(
          Div()
            .class('q')
            .text(() => {
              const v = decided()[req.requestId];
              if (v === undefined) return t('feed.permRequest', { tool: req.tool });
              return v ? t('feed.permAllowed') : t('feed.permDenied');
            }),
          Div().class('cmd').text(req.summary),
          Div()
            .class('btns')
            .children(
              View('r-button')
                .attr('type', 'warning')
                .text(() => t('action.deny'))
                .on('click', () => decide(req.requestId, false)),
              View('r-button')
                .attr('type', 'primary')
                .text(() => t('action.allow'))
                .on('click', () => decide(req.requestId, true)),
            ),
        );

    const feedItem = (item: FeedItem) => {
      const ev = item.ev;
      switch (ev.kind) {
        case 'user':
          return Div().class('ev user').text(ev.text);
        case 'text':
          return Div().class('ev text').text(ev.text);
        case 'tool':
          // 结果可能还没到 (工具正在跑),所以先渲染调用行，拿到结果再往里填
          return View('details')
            .class('ev tool')
            .attr('data-tool-id', ev.id ?? '')
            .children(
              View('summary').text(`⚙ ${ev.tool}  ${ev.summary}`),
              View('pre')
                .class('tool-out')
                .text(() => toolOutputs()[ev.id ?? ''] ?? t('feed.toolRunning')),
            );
        case 'toolResult':
          // 结果本身不单独占一行，只把内容塞进上面那次调用的折叠区
          return null;
        case 'permission':
          return permCard(ev.req);
        case 'status':
          return Div()
            .class('ev meta')
            .text(() =>
              ev.status === 'interrupted' ? t('feed.stopped') : t('feed.failed', { detail: ev.detail ?? '' }),
            );
        case 'result': {
          const cost = ev.costUsd != null ? ` · $${ev.costUsd.toFixed(3)}` : '';
          const dur = ev.durationMs != null ? ` · ${Math.round(ev.durationMs / 1000)}s` : '';
          return Div()
            .class('ev meta')
            .text(() => `${ev.ok ? t('feed.done') : t('feed.resultFailed')}${dur}${cost}`);
        }
        default:
          return Div();
      }
    };

    const backBtn = (onClick: () => void) =>
      View('button')
        .class('back')
        .text(() => t('action.back'))
        .on('click', onClick);

    // ── 根 ────────────────────────────────────────────────────────────
    const root = Div()
      .class('app')
      .children(
        View('header')
          .class('appbar')
          .children(
            Div()
              .class('brand')
              .children(
                Div().class(() => (conn() ? 'dot on' : 'dot')),
                View('span').class('name').text('tether'),
              ),
            Div().class('spacer'),
            // 语言用 select 而非 toggle 按钮:按钮只能在两门语言间来回切,
            // 加第三门就得重做交互;下拉天然可扩展(选项来自 i18n 的 LOCALES)
            View('r-select')
              .id('lang-select')
              .class('lang-select')
              .attr('trigger', 'click')
              .attr('title', () => t('nav.language'))
              .attr('aria-label', () => t('nav.language'))
              .on('change', (e) => {
                const v = (e as CustomEvent<{ value?: string }>).detail?.value;
                if (v) setLocale(v);
              })
              .children(...LOCALES.map((l) => View('r-option').attr('value', l.value).text(l.label))),
            View('a')
              .class('icon-btn')
              .attr('href', REPO_URL)
              .attr('target', '_blank')
              .attr('rel', 'noreferrer')
              .attr('title', () => t('nav.github'))
              .attr('aria-label', () => t('nav.github'))
              .children(View('r-icon').attr('name', 'github').attr('size', '18')),
            View('r-theme-switch'),
          ),
        // 登录门
        Show({
          when: () => !authed(),
          children: () =>
            Div()
              .class('gate')
              .children(
                View('h2').text('tether'),
                View('label')
                  .class('field-label')
                  .text(() => t('login.label')),
                View('input')
                  .id('login-key')
                  .attr('type', 'password')
                  .attr('autocomplete', 'current-password')
                  .attr('placeholder', () => t('login.placeholder'))
                  .on('keydown', (e) => {
                    if ((e as KeyboardEvent).key === 'Enter') void loginSubmit((e.target as HTMLInputElement).value);
                  }),
                View('r-button')
                  .attr('type', 'primary')
                  .text(() => t('login.submit'))
                  .on(
                    'click',
                    () => void loginSubmit((document.getElementById('login-key') as HTMLInputElement).value),
                  ),
              ),
        }),
        // 看板
        Show({
          when: () => authed(),
          children: () =>
            View('main')
              .class('board')
              .children(
                For<DeviceSummary>({ each: () => devices(), key: (d) => d.id, render: (d) => deviceCard(d) }),
                Show({
                  when: () => devices().length === 0,
                  children: () =>
                    Div()
                      .class('empty big')
                      .text(() => t('board.noDevice')),
                }),
              ),
        }),
        // 会话层
        Div()
          .class('layer')
          .style(
            'display',
            layerShown(() => !!sess()),
          )
          .children(
            Div()
              .class('bar')
              .children(
                backBtn(() => setSess(null)),
                Div()
                  .class('info')
                  .children(
                    Div()
                      .class('title')
                      .text(() => sess()?.title || t('session.untitled')),
                    Div()
                      .class('sub')
                      .text(() => {
                        const s = sess();
                        return s ? `${deviceName(s.deviceId)} · ${shortPath(s.cwd)}` : '';
                      }),
                  ),
                Div().class('spacer'),
                View('r-button')
                  .attr('type', 'warning')
                  .text(() => t('action.stop'))
                  .on('click', () => {
                    const s = sess();
                    if (s) send({ t: 'task.stop', deviceId: s.deviceId, sessionId: s.sessionId });
                  }),
              ),
            Div()
              .id('feed')
              .children(For<FeedItem>({ each: () => feed(), key: (i) => i.k, render: feedItem })),
            Div()
              .class(() => {
                const w = working();
                return w ? (w === 'offline' || w === 'perm' ? 'working show warn' : 'working show') : 'working';
              })
              .children(
                Div().class('spin'),
                View('span').text(() => {
                  const w = working();
                  return w ? t(WORKING_KEY[w]) : '';
                }),
              ),
            // 整个输入区。菜单要浮在它上方，所以由它当定位基准——
            // 菜单**不能**塞进 .slash-bar:那个有 overflow-x:auto，会把浮出去的部分裁掉
            // (第一版就是这么写的，菜单渲染出来了却看不见)。
            Div()
              .class('composer-area')
              .children(
                // 输入 `/` 时的命令补全 (和 Claude Code / Codex 的输入框一个路子)
                Div()
                  .class(() => (menu().length ? 'slash-menu show' : 'slash-menu'))
                  .children(
                    For<SlashCommand>({
                      each: () => menu(),
                      key: (c) => c.name,
                      render: (c) =>
                        Div()
                          .class(() => (menu()[menuIdx()]?.name === c.name ? 'slash-item active' : 'slash-item'))
                          // mousedown 而不是 click:click 之前 textarea 会先失焦，菜单就被关掉了
                          .on('mousedown', (e) => {
                            e.preventDefault();
                            pickCommand(c);
                          })
                          .children(
                            View('span').class('cmd').text(c.name),
                            View('span')
                              .class('desc')
                              .text(() => t(c.descKey)),
                          ),
                    }),
                  ),
                // 斜杠命令快捷条：手机上查用量/模型不用打字
                Div()
                  .class('slash-bar')
                  .children(
                    ...SLASH_CHIPS.map((c) =>
                      View('button')
                        .class('chip')
                        .text(c)
                        .on('click', () => sendSlash(c)),
                    ),
                  ),
                Div()
                  .class('composer')
                  .children(
                    View('textarea')
                      .id('msg-input')
                      .attr('placeholder', () => t('composer.placeholder'))
                      .attr('rows', '1'),
                    View('button').id('msg-mic').class('mic').text('🎤'),
                    View('r-button')
                      .attr('type', 'primary')
                      .text(() => t('action.send'))
                      .on('click', sendMsg),
                  ),
              ),
          ),
        // 新任务层
        Div()
          .class('layer')
          .style(
            'display',
            layerShown(() => !!taskFor()),
          )
          .children(
            Div()
              .class('bar')
              .children(
                backBtn(() => setTaskFor(null)),
                Div()
                  .class('info')
                  .children(
                    Div()
                      .class('title')
                      .text(() => t('task.title')),
                    Div()
                      .class('sub')
                      .text(() => taskFor()?.name ?? ''),
                  ),
              ),
            Div()
              .class('form')
              .children(
                View('label')
                  .class('field-label')
                  .text(() => t('task.dirLabel')),
                // 只有设备自报了常用目录才显示下拉;没有就直接用下面的输入框,
                // 不预设任何路径(路径含用户名等信息,该由使用者自己决定要不要给出来)
                Show({
                  when: () => (taskFor()?.projects.length ?? 0) > 0,
                  children: () =>
                    View('r-select')
                      .id('task-proj')
                      .attr('trigger', 'click')
                      .attr('placeholder', () => t('task.dirPick'))
                      .on('change', (e) => {
                        const v = (e as CustomEvent<{ value?: string }>).detail?.value;
                        setPickedCwd(v ?? '');
                      })
                      .children(
                        For<string>({
                          each: () => taskFor()?.projects ?? [],
                          key: (p) => p,
                          render: (p) => View('r-option').attr('value', p).text(shortPath(p)),
                        }),
                      ),
                }),
                View('input')
                  .id('task-cwd')
                  .attr('placeholder', () => t('task.dirPlaceholder')),
                View('label')
                  .class('field-label')
                  .text(() => t('task.promptLabel')),
                View('textarea')
                  .id('task-prompt')
                  .attr('placeholder', () => t('task.promptPlaceholder')),
                View('button')
                  .id('task-mic')
                  .class('mic')
                  .text(() => t('action.voice')),
                View('r-button')
                  .attr('type', 'primary')
                  .text(() => t('task.submit'))
                  .on('click', submitTask),
              ),
          ),
        // 预览层
        Div()
          .class('layer')
          .style(
            'display',
            layerShown(() => !!previewFor()),
          )
          .children(
            Div()
              .class('bar')
              .children(
                backBtn(() => setPreviewFor(null)),
                Div()
                  .class('info')
                  .children(
                    Div()
                      .class('title')
                      .text(() => t('preview.title')),
                    Div()
                      .class('sub')
                      .text(() => previewFor()?.name ?? ''),
                  ),
              ),
            Div()
              .class('form')
              .children(
                View('label')
                  .class('field-label')
                  .text(() => t('preview.portLabel')),
                View('input').id('preview-port').attr('inputmode', 'numeric').attr('placeholder', '5173'),
                View('r-button')
                  .attr('type', 'primary')
                  .text(() => t('preview.open'))
                  .on('click', () => {
                    const dev = previewFor();
                    const port = Number((document.getElementById('preview-port') as HTMLInputElement).value || '5173');
                    if (!dev || !port) return toast('preview.badPort');
                    window.open(`/p/${encodeURIComponent(dev.id)}/${port}/`, '_blank');
                  }),
                Div()
                  .class('hint')
                  .text(() => t('preview.hint')),
              ),
          ),
      );

    container.replaceChildren(root.build());

    // ── 挂载后的命令式接线 (层用 display 切换，元素常驻 DOM) ──────────────
    wireAutosize('msg-input');
    wireAutosize('task-prompt');
    const voiceOpts = {
      onError: (e: VoiceError) =>
        message?.error(e.kind === 'denied' ? t('voice.denied') : t('voice.error', { error: e.detail })),
      lang: speechLang,
    };
    wireVoice('msg-mic', 'msg-input', voiceOpts);
    wireVoice('task-mic', 'task-prompt', voiceOpts);
    const msgInput = document.getElementById('msg-input') as HTMLTextAreaElement;
    msgInput.addEventListener('input', refreshMenu);
    msgInput.addEventListener('keydown', (e) => {
      if (menuKeydown(e)) return; // 菜单开着时上下键/回车归它
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) sendMsg();
    });
    // 失焦收起，但要等一拍——否则点菜单项时会先关掉再触发点击
    msgInput.addEventListener('blur', () => setTimeout(() => setMenu([]), 120));

    // 语言下拉要显示当前语言,但**不能**因此触发 change(那会变成"每次刷新都设一次语言")
    queueMicrotask(() => {
      const sel = document.getElementById('lang-select') as
        (HTMLElement & { selectOptionElement?: (el: Element | null, dispatch?: boolean) => void }) | null;
      if (!sel) return;
      const cur = currentLocale();
      const opt = Array.from(sel.querySelectorAll('r-option')).find((o) => o.getAttribute('value') === cur);
      sel.setAttribute('defaultValue', cur);
      sel.setAttribute('value', cur);
      sel.selectOptionElement?.(opt ?? null, false);
    });

    // 启动：已有 cookie 直接进，没有露出登录门
    void fetch('/api/me').then((r) => {
      if (r.status === 204) {
        setAuthed(true);
        connect();
      }
    });

    return dispose;
  });
}
