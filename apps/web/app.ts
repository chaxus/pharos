/**
 * tether 网页应用 —— 照 weread 约定用 ranui/builder 命令式挂载。
 *
 * 单页 + 应用内切视图（设备/终端/日志），中转连接常驻（切视图不断连）。
 * 终端用 xterm 自渲染、走中转传输；命令输入/输出记进 IndexedDB。
 */

import { createRoot, signal, Div, View, For, Show } from 'ranui/builder';
import type { DeviceInfo } from '@alixex/tether-protocol';
import { RelayClient, type ConnStatus } from '@/lib/relay';
import { mountTerminal, type MountedTerminal } from '@/lib/terminal';
import { config, relayApi } from '@/lib/config';
import { completeLoginIfCallback, currentUser, getToken, isConfigured, login, logout } from '@/lib/auth';
import { appendLog, allLogs, clearLogs, type LogEntry } from '@/store/logs';
import { createCmdLogger } from '@/lib/cmdlog';
import { getProjects, addProject, removeProject, type Project } from '@/lib/projects';

type ViewKind = 'portal' | 'terminal' | 'logs';

/** 用户名下已登记的设备（含离线的）——区别于 devices()，那是当前在线的。 */
interface OwnDevice {
  id: string;
  name: string;
  online: boolean;
}

const fmtTime = (ts: number): string => {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
};

function download(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountApp(): void {
  const container = document.getElementById('app');
  if (!container) return;

  createRoot((dispose) => {
    // 每次重连都重新取 token（过期换新的不用重建客户端）。
    const relay = new RelayClient(config.relayWs, getToken);
    const [view, setView] = signal<ViewKind>('portal');
    const [devices, setDevices] = signal<DeviceInfo[]>([]);
    const [status, setStatus] = signal<string>('连接中…');
    const [logs, setLogs] = signal<LogEntry[]>([]);
    const [activeName, setActiveName] = signal<string>('');
    const [projVer, setProjVer] = signal<number>(0);
    const [addingFor, setAddingFor] = signal<string | null>(null);
    const [me, setMe] = signal<string>(''); // 展示名（来自中转 /me）
    const [gate, setGate] = signal<string>(''); // 非空=门禁拦截提示
    const [needLogin, setNeedLogin] = signal<boolean>(false);
    const [ownDevices, setOwnDevices] = signal<OwnDevice[]>([]);
    const [newToken, setNewToken] = signal<string>(''); // 刚发的设备令牌（只显示这一次）
    let projName = '';
    let projDir = '';
    let newDeviceName = '';
    const bump = () => setProjVer(projVer() + 1);

    /** 调中转 HTTP API：带上 Bearer（本地开发无 token 时中转靠 TETHER_DEV_USER 放行）。 */
    async function api(path: string, init?: RequestInit): Promise<Response> {
      const token = getToken();
      const headers = new Headers(init?.headers);
      if (token) headers.set('Authorization', `Bearer ${token}`);
      if (init?.body) headers.set('Content-Type', 'application/json');
      return fetch(relayApi(path), { ...init, headers });
    }

    /**
     * 门禁 + 启动。WS 握手拿不到 HTTP 状态码，所以先用 /me 判定，通过了才连 WS。
     * 顺序：处理 OIDC 回调 → 查 /me → 连中转。
     */
    async function bootstrap(): Promise<void> {
      if (isConfigured()) {
        try {
          await completeLoginIfCallback();
        } catch (e) {
          setGate((e as Error).message);
        }
      }
      try {
        const r = await api('/me');
        if (r.status === 401) {
          setNeedLogin(true);
          setGate(
            isConfigured()
              ? '需要登录才能使用'
              : '中转要求身份，但网页未配置 IdP（设 VITE_OIDC_ISSUER / VITE_OIDC_CLIENT_ID）',
          );
          return;
        }
        if (!r.ok) {
          // 403 = 配额满等中转侧的拒绝，正文里有原因。
          setGate(`中转拒绝：${r.status} ${await r.text()}`);
          return;
        }
        const j = (await r.json()) as { sub: string; label?: string };
        setMe(j.label || j.sub);
        setNeedLogin(false);
        setGate('');
        relay.connect();
        await refreshOwnDevices();
      } catch {
        setGate('连不上中转（检查 VITE_RELAY_URL、以及中转是否在跑）');
      }
    }

    async function refreshOwnDevices(): Promise<void> {
      try {
        const r = await api('/devices');
        if (!r.ok) return;
        const j = (await r.json()) as { devices: OwnDevice[] };
        setOwnDevices(j.devices);
      } catch {
        /* 列不出来不阻塞主流程 */
      }
    }

    async function createDevice(): Promise<void> {
      const name = newDeviceName.trim();
      if (!name) return;
      const r = await api('/devices', { method: 'POST', body: JSON.stringify({ name }) });
      if (!r.ok) return setGate(`建设备失败：${await r.text()}`);
      const j = (await r.json()) as { token: string };
      setNewToken(j.token); // 明文只此一次，之后库里只有哈希
      newDeviceName = '';
      await refreshOwnDevices();
    }

    async function revokeDevice(id: string): Promise<void> {
      const r = await api(`/devices/${id}`, { method: 'DELETE' });
      if (!r.ok) return setGate(`吊销失败：${await r.text()}`);
      await refreshOwnDevices();
    }

    relay.onStatus((s: ConnStatus) => setStatus(s === 'open' ? '已连接' : s === 'connecting' ? '连接中…' : '已断开'));
    relay.onDevices((d) => {
      setDevices(d);
      void refreshOwnDevices(); // 上下线时同步"我的设备"的在线态
    });
    void bootstrap();

    let term: MountedTerminal | null = null;
    const shown = (v: ViewKind) => () => (view() === v ? '' : 'none');

    function openTerminal(dev: DeviceInfo, project?: Project): void {
      setActiveName(project ? `${dev.name} · ${project.name}` : dev.name);
      setView('terminal');
      const host = document.getElementById('term-host');
      if (!host) return;
      term?.dispose();
      host.replaceChildren();

      const session = relay.openPty(dev.id, 80, 24, project ? { session: project.id, cwd: project.dir } : undefined);

      // 命令切分：优先 OSC 133 精确切（带退出码），否则回退 Enter 启发式。
      const logger = createCmdLogger(
        (r) =>
          void appendLog({
            id: crypto.randomUUID(),
            ts: r.ts,
            deviceId: dev.id,
            deviceName: dev.name,
            input: r.input,
            output: r.output,
            exitCode: r.exitCode,
          }),
      );
      term = mountTerminal(host, session, {
        onInput: logger.onInput,
        onOutput: logger.onOutput,
        onExit: logger.onExit,
      });
      queueMicrotask(() => term?.refit());
    }

    async function showLogs(): Promise<void> {
      setView('logs');
      setLogs(await allLogs());
    }

    const field = (label: string, value: string, oninput: (v: string) => void) =>
      Div()
        .class('field')
        .children(
          View('label').class('field-label').text(label),
          View('input')
            .class('field-input')
            .attr('value', value)
            .on('input', (e) => oninput((e.target as HTMLInputElement).value)),
        );

    // ── 构建 ──
    const tab = (label: string, v: ViewKind, onClick: () => void) =>
      View('button')
        .class(() => (view() === v ? 'tab active' : 'tab'))
        .text(label)
        .on('click', onClick);

    const projectRow = (d: DeviceInfo, p: Project) =>
      Div()
        .class('proj-row')
        .children(
          Div()
            .class('proj-info')
            .children(View('span').class('proj-name').text(p.name), View('span').class('proj-dir').text(p.dir)),
          Div().class('spacer'),
          View('button')
            .class('btn btn-sm')
            .text('打开')
            .on('click', () => openTerminal(d, p)),
          View('button')
            .class('btn btn-sm')
            .text('删除')
            .on('click', () => {
              removeProject(d.id, p.id);
              bump();
            }),
        );

    /** 「我的设备」一行：登记过的设备（含离线），可吊销令牌。 */
    const ownRow = (d: OwnDevice) =>
      Div()
        .class('proj-row')
        .children(
          Div()
            .class('proj-info')
            .children(View('span').class('proj-name').text(d.name), View('span').class('proj-dir').text(d.id)),
          View('span')
            .class(d.online ? 'pill online' : 'pill')
            .text(d.online ? '在线' : '离线'),
          Div().class('spacer'),
          View('button')
            .class('btn btn-sm')
            .text('吊销')
            .on('click', () => void revokeDevice(d.id)),
        );

    const deviceCard = (d: DeviceInfo) =>
      Div()
        .class('card')
        .children(
          Div()
            .class('card-hd')
            .children(
              Div().children(Div().class('card-title').text(d.name), Div().class('card-host').text(d.id)),
              View('span').class('pill online').children(View('span').class('dot'), View('span').text('在线')),
            ),
          Div()
            .class('card-actions')
            .children(
              View('button')
                .class('btn primary')
                .text('打开终端')
                .on('click', () => openTerminal(d)),
              View('button')
                .class('btn')
                .text('＋ 项目')
                .on('click', () => setAddingFor(addingFor() === d.id ? null : d.id)),
            ),
          Show({
            when: () => addingFor() === d.id,
            children: () =>
              Div()
                .class('add-proj')
                .children(
                  field('项目名', '', (v) => (projName = v)),
                  field('目录（绝对路径）', '', (v) => (projDir = v)),
                  Div()
                    .class('card-actions')
                    .children(
                      View('button')
                        .class('btn primary btn-sm')
                        .text('添加')
                        .on('click', () => {
                          if (projName.trim() && projDir.trim()) {
                            addProject(d.id, projName, projDir);
                            projName = '';
                            projDir = '';
                            setAddingFor(null);
                            bump();
                          }
                        }),
                      View('button')
                        .class('btn btn-sm')
                        .text('取消')
                        .on('click', () => setAddingFor(null)),
                    ),
                ),
          }),
          Div()
            .class('projects')
            .children(
              For<Project>({
                each: () => {
                  projVer();
                  return getProjects(d.id);
                },
                key: (p) => p.id,
                render: (p) => projectRow(d, p),
              }),
            ),
        );

    const logRow = (l: LogEntry) =>
      View('details')
        .class('log')
        .children(
          View('summary').children(
            View('span').class('log-time').text(fmtTime(l.ts)),
            View('span').class('log-cmd').text(`$ ${l.input}`),
            l.exitCode === undefined
              ? View('span')
              : View('span')
                  .class(l.exitCode === 0 ? 'pill' : 'pill err')
                  .text(`exit ${l.exitCode}`),
            View('span').class('pill').text(l.deviceName),
          ),
          Div()
            .class('log-io')
            .children(
              Div().class('io-label').text('输入'),
              View('pre').text(l.input),
              Div().class('io-label').text('输出'),
              View('pre').text(l.output),
            ),
        );

    const root = Div()
      .class('app')
      .children(
        View('header')
          .class('appbar')
          .children(
            Div().class('brand').children(View('span').class('dot'), View('span').class('name').text('tether')),
            Div()
              .class('tabs')
              .children(
                tab('设备', 'portal', () => setView('portal')),
                tab('终端', 'terminal', () => setView('terminal')),
                tab('日志', 'logs', () => void showLogs()),
              ),
            Div().class('spacer'),
            Show({ when: () => !!me(), children: () => View('span').class('me').text(me) }),
            Show({
              when: () => !!currentUser(),
              children: () =>
                View('button')
                  .class('btn btn-sm')
                  .text('退出')
                  .on('click', () => {
                    logout();
                    location.reload();
                  }),
            }),
            View('span').class('status').text(status),
            View('r-theme-switch'),
          ),
        // 门禁：未登录 / 中转拒绝
        Show({
          when: () => !!gate() || needLogin(),
          children: () =>
            Div()
              .class('gate')
              .children(
                View('p').text(gate),
                Show({
                  when: () => needLogin() && isConfigured(),
                  children: () =>
                    View('button')
                      .class('btn primary')
                      .text('登录')
                      .on('click', () => void login().catch((e: Error) => setGate(e.message))),
                }),
              ),
        }),
        // 设备
        Div()
          .class('view')
          .style('display', shown('portal'))
          .children(
            // 设备自助：自己建令牌、自己吊销（不用找管理员）
            Div()
              .class('own-devices')
              .children(
                View('h3').class('section-title').text('我的设备'),
                Div()
                  .class('add-proj')
                  .children(
                    field('新设备名（如"这台 Mac"）', '', (v) => (newDeviceName = v)),
                    View('button')
                      .class('btn primary btn-sm')
                      .text('生成设备令牌')
                      .on('click', () => void createDevice()),
                  ),
                Show({
                  when: () => !!newToken(),
                  children: () =>
                    Div()
                      .class('token-box')
                      .children(
                        View('p')
                          .class('token-note')
                          .text('令牌只显示这一次。写进该设备 agent 的 .env（DEVICE_TOKEN=）后再关掉：'),
                        View('code').class('token').text(newToken),
                        Div()
                          .class('card-actions')
                          .children(
                            View('button')
                              .class('btn btn-sm')
                              .text('复制')
                              .on('click', () => void navigator.clipboard.writeText(newToken())),
                            View('button')
                              .class('btn btn-sm')
                              .text('我已保存')
                              .on('click', () => setNewToken('')),
                          ),
                      ),
                }),
                Div().children(
                  For<OwnDevice>({ each: () => ownDevices(), key: (d) => d.id, render: (d) => ownRow(d) }),
                ),
                Show({
                  when: () => ownDevices().length === 0,
                  children: () => View('p').class('empty').text('还没登记设备。先生成一个令牌，再在设备上跑 agent。'),
                }),
              ),
            Div()
              .class('devices')
              .children(For<DeviceInfo>({ each: () => devices(), key: (d) => d.id, render: (d) => deviceCard(d) })),
            Show({
              when: () => devices().length === 0,
              children: () => View('p').class('empty').text('暂无在线设备（确认中转与 agent 已连上）'),
            }),
          ),
        // 终端
        Div()
          .class('view')
          .style('display', shown('terminal'))
          .children(
            Div()
              .class('term-bar')
              .children(
                View('span')
                  .class('term-title')
                  .text(() => (activeName() ? `终端 · ${activeName()}` : '终端')),
                Div().class('spacer'),
                View('button')
                  .class('btn')
                  .text('返回设备')
                  .on('click', () => setView('portal')),
              ),
            Div().id('term-host').class('term-host'),
            Show({
              when: () => !activeName(),
              children: () => View('p').class('empty').text('从「设备」里选一台打开终端'),
            }),
          ),
        // 日志
        Div()
          .class('view')
          .style('display', shown('logs'))
          .children(
            Div()
              .class('logs-bar')
              .children(
                View('button')
                  .class('btn')
                  .text('刷新')
                  .on('click', () => void showLogs()),
                Div().class('spacer'),
                View('button')
                  .class('btn')
                  .text('导出 JSON')
                  .on('click', () => download('tether-logs.json', JSON.stringify(logs(), null, 2), 'application/json')),
                View('button')
                  .class('btn')
                  .text('清空')
                  .on('click', () => void clearLogs().then(() => showLogs())),
              ),
            Div().children(For<LogEntry>({ each: () => logs(), key: (l) => l.id, render: (l) => logRow(l) })),
            Show({ when: () => logs().length === 0, children: () => View('p').class('empty').text('还没有命令日志') }),
          ),
      );

    container.replaceChildren(root.build());
    window.addEventListener('pagehide', () => term?.dispose(), { once: true });
    return dispose;
  });
}
