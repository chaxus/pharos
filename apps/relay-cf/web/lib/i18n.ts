/**
 * 多语言 —— ranui/i18n(引擎在 ranuts)+ builder signal 做响应式。
 *
 * 用法：文案一律写成 `.text(() => t('key'))` 而不是 `.text(t('key'))`——
 * 前者是 builder 的响应式绑定，`t()` 内部读了 locale signal，切语言时整页自动更新;
 * 后者只在构建时求值一次，切了语言不会变。
 */
import { signal } from 'ranui/builder';
import { createI18n } from 'ranui/i18n';

/** 中文简体是基准字典 (键即中文场景下的完整文案),英文按同一批键翻译。 */
const zhCN = {
  // 顶栏 / 通用
  'app.name': 'tether',
  'nav.github': 'GitHub 仓库',
  'nav.language': '切换语言',
  'action.back': '‹ 返回',
  'action.stop': '停止',
  'action.send': '发送',
  'action.preview': '预览',
  'action.newTask': '新任务',
  'action.allow': '允许',
  'action.deny': '拒绝',
  'action.voice': '🎤 语音输入',

  // 登录
  'login.label': '访问密钥（部署时设置的 TETHER_KEY）',
  'login.placeholder': '密钥',
  'login.submit': '进入',
  'login.wrongKey': '密钥不对',

  // 看板
  'board.noDevice': '还没有设备。在每台 Mac 上跑一次 CLI 即可接入。',
  'board.noSession': '暂无会话',
  'board.needApproval': '需批准',
  'session.untitled': '(会话)',

  // 会话状态
  'status.running': '运行中',
  'status.waiting': '等批准',
  'status.done': '完成',
  'status.error': '出错',
  'status.interrupted': '已停止',

  // 状态条
  'working.sent': '已发送，等待设备响应…',
  'working.run': '正在执行…',
  'working.perm': '等待你批准（见上方卡片）',
  'working.offline': '连接断开，重连中…',

  // 会话流
  'feed.permRequest': '请求使用 {tool}',
  'feed.permAllowed': '✓ 已允许',
  'feed.permDenied': '✕ 已拒绝',
  'feed.stopped': '已停止',
  'feed.failed': '出错:{detail}',
  'feed.done': '✓ 完成',
  'feed.resultFailed': '✕ 失败',
  'composer.placeholder': '继续对话…',

  // 新任务
  'task.title': '新任务',
  'task.dirLabel': '项目目录',
  'task.dirManual': '(手动输入)',
  'task.dirPlaceholder': '或手动输入绝对路径，如 /Users/me/dev/xxx',
  'task.promptLabel': '要做什么',
  'task.promptPlaceholder': '描述任务…',
  'task.submit': '派活',
  'task.needDir': '先选或填项目目录',
  'task.needPrompt': '说点什么吧',

  // 预览
  'preview.title': '页面预览',
  'preview.portLabel': '本机端口（dev server 跑在设备的哪个端口）',
  'preview.open': '打开预览',
  'preview.hint': '在新标签页打开 /p/设备/端口/;HMR 热更新不生效，手动刷新即可。',
  'preview.badPort': '端口不对',

  // 连接 / 语音
  'conn.reconnecting': '连接断开，正在重连…',
  'voice.denied': '麦克风权限被拒绝',
  'voice.error': '语音识别出错:{error}',
};

const en: Record<keyof typeof zhCN, string> = {
  'app.name': 'tether',
  'nav.github': 'GitHub repository',
  'nav.language': 'Switch language',
  'action.back': '‹ Back',
  'action.stop': 'Stop',
  'action.send': 'Send',
  'action.preview': 'Preview',
  'action.newTask': 'New task',
  'action.allow': 'Allow',
  'action.deny': 'Deny',
  'action.voice': '🎤 Voice input',

  'login.label': 'Access key (the TETHER_KEY you set when deploying)',
  'login.placeholder': 'Key',
  'login.submit': 'Enter',
  'login.wrongKey': 'Wrong key',

  'board.noDevice': 'No devices yet. Run the CLI once on each machine to connect it.',
  'board.noSession': 'No sessions',
  'board.needApproval': 'Needs approval',
  'session.untitled': '(session)',

  'status.running': 'Running',
  'status.waiting': 'Awaiting approval',
  'status.done': 'Done',
  'status.error': 'Error',
  'status.interrupted': 'Stopped',

  'working.sent': 'Sent, waiting for the device…',
  'working.run': 'Working…',
  'working.perm': 'Waiting for your approval (see the card above)',
  'working.offline': 'Disconnected, reconnecting…',

  'feed.permRequest': 'Wants to use {tool}',
  'feed.permAllowed': '✓ Allowed',
  'feed.permDenied': '✕ Denied',
  'feed.stopped': 'Stopped',
  'feed.failed': 'Error: {detail}',
  'feed.done': '✓ Done',
  'feed.resultFailed': '✕ Failed',
  'composer.placeholder': 'Continue the conversation…',

  'task.title': 'New task',
  'task.dirLabel': 'Project directory',
  'task.dirManual': '(type manually)',
  'task.dirPlaceholder': 'Or type an absolute path, e.g. /Users/me/dev/xxx',
  'task.promptLabel': 'What to do',
  'task.promptPlaceholder': 'Describe the task…',
  'task.submit': 'Dispatch',
  'task.needDir': 'Pick or type a project directory first',
  'task.needPrompt': 'Say something first',

  'preview.title': 'Page preview',
  'preview.portLabel': 'Local port (which port the dev server runs on)',
  'preview.open': 'Open preview',
  'preview.hint': 'Opens /p/device/port/ in a new tab; HMR does not work, just refresh manually.',
  'preview.badPort': 'Invalid port',

  'conn.reconnecting': 'Disconnected, reconnecting…',
  'voice.denied': 'Microphone permission denied',
  'voice.error': 'Speech recognition error: {error}',
};

export type MsgKey = keyof typeof zhCN;

/** 浏览器语言里带 zh 就用中文，否则英文;用户手动切过则以持久化的选择为准。 */
const i18n = createI18n<Record<MsgKey, string>>({
  locale: 'en',
  fallbackLocale: 'en',
  messages: { 'zh-CN': zhCN, en },
  persist: true,
  storageKey: 'tether-locale',
  detectNavigator: true,
});

const [localeSignal, setLocaleSignal] = signal<string>(i18n.locale);
i18n.onChange((l: string) => {
  setLocaleSignal(l);
  document.documentElement.lang = l;
});
document.documentElement.lang = i18n.locale;

/** 响应式翻译：读一次 locale signal 建立依赖，切语言时所有绑定自动重算。 */
export function t(key: MsgKey, params?: Record<string, string | number>): string {
  localeSignal();
  return i18n.t(key, params);
}

export const currentLocale = (): string => localeSignal();

/** 两种语言来回切 (导航栏那颗按钮)。 */
export function toggleLocale(): void {
  i18n.setLocale(i18n.locale.startsWith('zh') ? 'en' : 'zh-CN');
}

/** 按钮上显示的是**将要切到**的语言，而不是当前语言。 */
export const nextLocaleLabel = (): string => (localeSignal().startsWith('zh') ? 'EN' : '中');
