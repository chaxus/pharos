/**
 * tether 网页应用 —— ranui/builder 响应式重构版 (约定同 apps/web/app.ts)。
 *
 * 视图分层：看板 (设备×会话) 常驻，会话/新任务/预览三个全屏层用 display 切换
 * (刻意不用 Show 卸载——层内元素要在挂载后接语音/自适应高度等命令式逻辑)。
 * 协议见 packages/protocol/src/control.ts;中转是 CF Worker + DO(src/hub.ts)。
 */
import { createRoot, signal, Div, View, For, Show } from 'ranui/builder';
import message from 'ranui/message';
import { debounce } from 'ranuts';
import type {
  DeviceSummary,
  SessionSummary,
  SessionEvent,
  PermissionRequest,
  RelayToWebCtl,
  WebToRelayCtl,
} from '@tether/protocol';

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

const WORKING_TEXT: Record<Exclude<WorkingMode, null>, string> = {
  sent: '已发送，等待设备响应…',
  run: '正在执行…',
  perm: '等待你批准（见上方卡片）',
  offline: '连接断开，重连中…',
};

const STATUS_TEXT: Record<string, string> = {
  running: '运行中',
  waiting: '等批准',
  done: '完成',
  error: '出错',
  interrupted: '已停止',
};

const shortPath = (p: string): string => (p.length > 34 ? '…' + p.slice(-32) : p);

function ago(ts: number): string {
  const s = Math.max(1, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

const toast = (text: string): void => message?.info(text);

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
        toast('连接断开，正在重连…');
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
        message?.error('密钥不对');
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
      const sel = document.getElementById('task-proj') as HTMLSelectElement;
      const cwdInput = document.getElementById('task-cwd') as HTMLInputElement;
      const promptEl = document.getElementById('task-prompt') as HTMLTextAreaElement;
      const cwd = cwdInput.value.trim() || sel.value;
      const prompt = promptEl.value.trim();
      if (!cwd) return toast('先选或填项目目录');
      if (!prompt) return toast('说点什么吧');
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
      setWorking('sent');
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
                .text(s.title || '(会话)'),
              Div()
                .class('sub')
                .text(`${STATUS_TEXT[s.status] ?? s.status} · ${shortPath(s.cwd)} · ${ago(s.updatedAt)}`),
            ),
          ...(s.status === 'waiting' ? [Div().class('badge').text('需批准')] : []),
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
                .text('预览')
                .on('click', () => setPreviewFor(d)),
              View('r-button')
                .attr('type', 'primary')
                .text('新任务')
                .on('click', () => {
                  setTaskFor(d);
                  queueMicrotask(() => (document.getElementById('task-prompt') as HTMLTextAreaElement)?.focus());
                }),
            ),
          ...(d.sessions.length === 0 ? [Div().class('empty').text('暂无会话')] : []),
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
              return v === undefined ? `请求使用 ${req.tool}` : v ? '✓ 已允许' : '✕ 已拒绝';
            }),
          Div().class('cmd').text(req.summary),
          Div()
            .class('btns')
            .children(
              View('r-button')
                .attr('type', 'warning')
                .text('拒绝')
                .on('click', () => decide(req.requestId, false)),
              View('r-button')
                .attr('type', 'primary')
                .text('允许')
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
          return Div().class('ev tool').text(`⚙ ${ev.tool}  ${ev.summary}`);
        case 'permission':
          return permCard(ev.req);
        case 'status':
          return Div()
            .class('ev meta')
            .text(ev.status === 'interrupted' ? '已停止' : `出错:${ev.detail ?? ''}`);
        case 'result': {
          const cost = ev.costUsd != null ? ` · $${ev.costUsd.toFixed(3)}` : '';
          const dur = ev.durationMs != null ? ` · ${Math.round(ev.durationMs / 1000)}s` : '';
          return Div()
            .class('ev meta')
            .text(`${ev.ok ? '✓ 完成' : '✕ 失败'}${dur}${cost}`);
        }
        default:
          return Div();
      }
    };

    const backBtn = (onClick: () => void) => View('button').class('back').text('‹ 返回').on('click', onClick);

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
                View('label').class('field-label').text('访问密钥（部署时设置的 TETHER_KEY）'),
                View('input')
                  .id('login-key')
                  .attr('type', 'password')
                  .attr('autocomplete', 'current-password')
                  .attr('placeholder', '密钥')
                  .on('keydown', (e) => {
                    if ((e as KeyboardEvent).key === 'Enter') void loginSubmit((e.target as HTMLInputElement).value);
                  }),
                View('r-button')
                  .attr('type', 'primary')
                  .text('进入')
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
                  children: () => Div().class('empty big').text('还没有设备。在每台 Mac 上跑一次 CLI 即可接入。'),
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
                      .text(() => sess()?.title || '(会话)'),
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
                  .text('停止')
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
                  return w ? WORKING_TEXT[w] : '';
                }),
              ),
            Div()
              .class('composer')
              .children(
                View('textarea').id('msg-input').attr('placeholder', '继续对话…').attr('rows', '1'),
                View('button').id('msg-mic').class('mic').text('🎤'),
                View('r-button').attr('type', 'primary').text('发送').on('click', sendMsg),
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
                    Div().class('title').text('新任务'),
                    Div()
                      .class('sub')
                      .text(() => taskFor()?.name ?? ''),
                  ),
              ),
            Div()
              .class('form')
              .children(
                View('label').class('field-label').text('项目目录'),
                View('select')
                  .id('task-proj')
                  .children(
                    For<string>({
                      each: () => {
                        const p = taskFor()?.projects ?? [];
                        return [...p, ''];
                      },
                      key: (p) => p,
                      render: (p) =>
                        View('option')
                          .attr('value', p)
                          .text(p ? shortPath(p) : '(手动输入)'),
                    }),
                  ),
                View('input').id('task-cwd').attr('placeholder', '或手动输入绝对路径，如 /Users/me/dev/xxx'),
                View('label').class('field-label').text('要做什么'),
                View('textarea').id('task-prompt').attr('placeholder', '描述任务…'),
                View('button').id('task-mic').class('mic').text('🎤 语音输入'),
                View('r-button').attr('type', 'primary').text('派活').on('click', submitTask),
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
                    Div().class('title').text('页面预览'),
                    Div()
                      .class('sub')
                      .text(() => previewFor()?.name ?? ''),
                  ),
              ),
            Div()
              .class('form')
              .children(
                View('label').class('field-label').text('本机端口（dev server 跑在设备的哪个端口）'),
                View('input').id('preview-port').attr('inputmode', 'numeric').attr('placeholder', '5173'),
                View('r-button')
                  .attr('type', 'primary')
                  .text('打开预览')
                  .on('click', () => {
                    const dev = previewFor();
                    const port = Number((document.getElementById('preview-port') as HTMLInputElement).value || '5173');
                    if (!dev || !port) return toast('端口不对');
                    window.open(`/p/${encodeURIComponent(dev.id)}/${port}/`, '_blank');
                  }),
                Div().class('hint').text('在新标签页打开 /p/设备/端口/;HMR 热更新不生效，手动刷新即可。'),
              ),
          ),
      );

    container.replaceChildren(root.build());

    // ── 挂载后的命令式接线 (层用 display 切换，元素常驻 DOM) ──────────────
    wireAutosize('msg-input');
    wireAutosize('task-prompt');
    wireVoice('msg-mic', 'msg-input');
    wireVoice('task-mic', 'task-prompt');
    const msgInput = document.getElementById('msg-input') as HTMLTextAreaElement;
    msgInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) sendMsg();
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

/** 输入框自适应高度 (超过一行自动长高，上限见 CSS max-height)。 */
function wireAutosize(id: string): void {
  const el = document.getElementById(id) as HTMLTextAreaElement | null;
  if (!el) return;
  const grow = debounce(() => {
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, 16);
  el.addEventListener('input', () => grow());
}

/** Web Speech API 的最小类型视图 (lib.dom 未收录)。 */
interface SpeechRec {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

/** 语音输入 (Web Speech API;不支持的浏览器隐藏按钮)。 */
function wireVoice(btnId: string, inputId: string): void {
  const btn = document.getElementById(btnId);
  const input = document.getElementById(inputId) as HTMLTextAreaElement | null;
  if (!btn || !input) return;
  type SRCtor = new () => SpeechRec;
  const SR =
    (window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor }).SpeechRecognition ??
    (window as unknown as { webkitSpeechRecognition?: SRCtor }).webkitSpeechRecognition;
  if (!SR) {
    btn.style.display = 'none';
    return;
  }
  let rec: SpeechRec | null = null;
  btn.addEventListener('click', () => {
    if (rec) {
      rec.stop(); // 再点一次 = 结束，onend 里收尾
      return;
    }
    rec = new SR();
    rec.lang = navigator.language || 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    // 追加而不是覆盖：识别期间已有内容保留在前面
    const base = input.value ? input.value.replace(/\s*$/, '') + ' ' : '';
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i]?.[0]?.transcript ?? '';
      input.value = base + text;
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') message?.error('麦克风权限被拒绝');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') message?.error(`语音识别出错:${e.error}`);
    };
    rec.onend = () => {
      btn.classList.remove('rec');
      rec = null;
      input.focus();
    };
    btn.classList.add('rec');
    try {
      rec.start();
    } catch {
      btn.classList.remove('rec');
      rec = null;
    }
  });
}
