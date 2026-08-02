/**
 * Internationalisation — ranui/i18n (engine from ranuts) plus a builder signal
 * to make it reactive.
 *
 * Always write copy as `.text(() => t('key'))`, never `.text(t('key'))`:
 * the first is a reactive binding and `t()` reads the locale signal, so the
 * whole page re-renders on a language switch. The second is evaluated once.
 */
import { signal } from 'ranui/builder';
import { createI18n } from 'ranui/i18n';

/**
 * English is the **base dictionary**: this project defaults to English and the
 * key set is defined here. Other locales translate the same keys and fall back
 * to English for anything they are missing.
 */
const en = {
  // Top bar / shared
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

  // Login
  'login.label': 'Access key (the TETHER_KEY you set when deploying)',
  'login.placeholder': 'Key',
  'login.submit': 'Enter',
  'login.wrongKey': 'Wrong key',

  // Board
  'board.noDevice': 'No devices yet. Run the CLI once on each machine to connect it.',
  'board.noSession': 'No sessions',
  'board.needApproval': 'Needs approval',
  'session.untitled': '(session)',

  // Session status
  'status.running': 'Running',
  'status.waiting': 'Awaiting approval',
  'status.done': 'Done',
  'status.error': 'Error',
  'status.interrupted': 'Stopped',

  // Status bar
  'working.sent': 'Sent, waiting for the device…',
  'working.run': 'Working…',
  'working.perm': 'Waiting for your approval (see the card above)',
  'working.offline': 'Disconnected, reconnecting…',

  // Session feed
  'feed.permRequest': 'Wants to use {tool}',
  'feed.permAllowed': '✓ Allowed',
  'feed.permDenied': '✕ Denied',
  'feed.stopped': 'Stopped',
  'feed.failed': 'Error: {detail}',
  'feed.done': '✓ Done',
  'feed.resultFailed': '✕ Failed',
  'composer.placeholder': 'Continue the conversation…',
  'feed.truncated': 'Earlier messages omitted (history too long)',
  'feed.toolRunning': 'Running…',
  'feed.toolNoOutput': '(no output)',
  'feed.toolFailed': 'Tool failed',

  // New task
  'task.title': 'New task',
  'task.dirLabel': 'Project directory',
  'task.dirPick': 'Pick a directory',
  'task.dirPlaceholder': 'Absolute path, e.g. /Users/me/dev/my-project',
  'task.promptLabel': 'What to do',
  'task.promptPlaceholder': 'Describe the task…',
  'task.submit': 'Dispatch',
  'task.needDir': 'Pick or type a project directory first',
  'task.needPrompt': 'Say something first',

  // Preview
  'preview.title': 'Page preview',
  'preview.portLabel': 'Local port (which port the dev server runs on)',
  'preview.open': 'Open preview',
  'preview.hint': 'Opens /p/device/port/ in a new tab; HMR does not work, just refresh manually.',
  'preview.badPort': 'Invalid port',

  // Commands, connection, dictation
  'cmd.usage': 'Subscription usage and limits',
  'cmd.context': 'Context window breakdown',
  'cmd.model': 'Show or switch model',
  'cmd.cost': 'Cost of this session',
  'cmd.compact': 'Compact the conversation',
  'cmd.status': 'Session and account status',
  'cmd.review': 'Review the working changes',
  'cmd.init': 'Generate a CLAUDE.md',
  'cmd.clear': 'Clear the conversation',
  'slash.hint': '↑↓ to select, Enter to pick',

  'conn.reconnecting': 'Disconnected, reconnecting…',
  'voice.denied': 'Microphone permission denied',
  'voice.error': 'Speech recognition error: {error}',
};

export type MsgKey = keyof typeof en;

const zhCN: Record<MsgKey, string> = {
  // Top bar / shared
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

  // Login
  'login.label': '访问密钥（部署时设置的 TETHER_KEY）',
  'login.placeholder': '密钥',
  'login.submit': '进入',
  'login.wrongKey': '密钥不对',

  // Board
  'board.noDevice': '还没有设备。在每台 Mac 上跑一次 CLI 即可接入。',
  'board.noSession': '暂无会话',
  'board.needApproval': '需批准',
  'session.untitled': '(会话)',

  // Session status
  'status.running': '运行中',
  'status.waiting': '等批准',
  'status.done': '完成',
  'status.error': '出错',
  'status.interrupted': '已停止',

  // Status bar
  'working.sent': '已发送，等待设备响应…',
  'working.run': '正在执行…',
  'working.perm': '等待你批准（见上方卡片）',
  'working.offline': '连接断开，重连中…',

  // Session feed
  'feed.permRequest': '请求使用 {tool}',
  'feed.permAllowed': '✓ 已允许',
  'feed.permDenied': '✕ 已拒绝',
  'feed.stopped': '已停止',
  'feed.failed': '出错:{detail}',
  'feed.done': '✓ 完成',
  'feed.resultFailed': '✕ 失败',
  'composer.placeholder': '继续对话…',
  'feed.truncated': '更早的消息已省略 (历史过长)',
  'feed.toolRunning': '执行中…',
  'feed.toolNoOutput': '(无输出)',
  'feed.toolFailed': '工具执行失败',

  // New task
  'task.title': '新任务',
  'task.dirLabel': '项目目录',
  'task.dirPick': '选择目录',
  'task.dirPlaceholder': '绝对路径，如 /Users/me/dev/my-project',
  'task.promptLabel': '要做什么',
  'task.promptPlaceholder': '描述任务…',
  'task.submit': '派活',
  'task.needDir': '先选或填项目目录',
  'task.needPrompt': '说点什么吧',

  // Preview
  'preview.title': '页面预览',
  'preview.portLabel': '本机端口（dev server 跑在设备的哪个端口）',
  'preview.open': '打开预览',
  'preview.hint': '在新标签页打开 /p/设备/端口/;HMR 热更新不生效，手动刷新即可。',
  'preview.badPort': '端口不对',

  // Commands, connection, dictation
  'cmd.usage': '订阅用量与额度',
  'cmd.context': '上下文占用明细',
  'cmd.model': '查看或切换模型',
  'cmd.cost': '本次会话花费',
  'cmd.compact': '压缩当前对话',
  'cmd.status': '会话与账号状态',
  'cmd.review': '审查当前改动',
  'cmd.init': '生成 CLAUDE.md',
  'cmd.clear': '清空对话',
  'slash.hint': '↑↓ 选择，回车确认',

  'conn.reconnecting': '连接断开，正在重连…',
  'voice.denied': '麦克风权限被拒绝',
  'voice.error': '语音识别出错:{error}',
};

/**
 * English by default; a Chinese browser locale switches automatically; an
 * explicit choice wins over both (persisted > navigator > `locale`).
 */
const i18n = createI18n<Record<MsgKey, string>>({
  locale: 'en',
  fallbackLocale: 'en',
  messages: { en, 'zh-CN': zhCN },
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

/** Reactive translate: reading the locale signal is what re-runs every binding on a switch. */
export function t(key: MsgKey, params?: Record<string, string | number>): string {
  localeSignal();
  return i18n.t(key, params);
}

export const currentLocale = (): string => localeSignal();

/**
 * UI locale → speech-recognition locale.
 *
 * The Web Speech API wants a full BCP 47 tag; bare `en` makes some browsers
 * refuse or fall back to the system language, so short tags are widened here.
 */
const SPEECH_LANG: Record<string, string> = {
  en: 'en-US',
  'zh-CN': 'zh-CN',
};

/** Recognition locale, following the UI language. */
export const speechLang = (): string => {
  const l = localeSignal();
  return SPEECH_LANG[l] ?? (l.includes('-') ? l : `${l}-${l.toUpperCase()}`);
};

/**
 * Selectable languages. Adding one means an entry here plus a dictionary; the
 * picker grows on its own. Labels are written in their own language.
 */
export const LOCALES: readonly { value: string; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'zh-CN', label: '简体中文' },
];

export function setLocale(locale: string): void {
  i18n.setLocale(locale);
}
