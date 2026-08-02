/**
 * 多语言 —— ranui/i18n(引擎在 ranuts)+ builder signal 做响应式。
 *
 * 用法：文案一律写成 `.text(() => t('key'))` 而不是 `.text(t('key'))`——
 * 前者是 builder 的响应式绑定，`t()` 内部读了 locale signal，切语言时整页自动更新;
 * 后者只在构建时求值一次，切了语言不会变。
 */
import { signal } from 'ranui/builder';
import { createI18n } from 'ranui/i18n';

/**
 * 英文是**基准字典**:本项目默认英文，键名与文案结构以它为准。
 * 其它语言 (目前只有中文简体) 按同一批键翻译，缺键时回落到英文。
 */
const en = {
  // 顶栏 / 通用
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

  // 登录
  'login.label': 'Access key (the TETHER_KEY you set when deploying)',
  'login.placeholder': 'Key',
  'login.submit': 'Enter',
  'login.wrongKey': 'Wrong key',

  // 看板
  'board.noDevice': 'No devices yet. Run the CLI once on each machine to connect it.',
  'board.noSession': 'No sessions',
  'board.needApproval': 'Needs approval',
  'session.untitled': '(session)',

  // 会话状态
  'status.running': 'Running',
  'status.waiting': 'Awaiting approval',
  'status.done': 'Done',
  'status.error': 'Error',
  'status.interrupted': 'Stopped',

  // 状态条
  'working.sent': 'Sent, waiting for the device…',
  'working.run': 'Working…',
  'working.perm': 'Waiting for your approval (see the card above)',
  'working.offline': 'Disconnected, reconnecting…',

  // 会话流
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

  // 新任务
  'task.title': 'New task',
  'task.dirLabel': 'Project directory',
  'task.dirPick': 'Pick a directory',
  'task.dirPlaceholder': 'Absolute path, e.g. /Users/me/dev/my-project',
  'task.promptLabel': 'What to do',
  'task.promptPlaceholder': 'Describe the task…',
  'task.submit': 'Dispatch',
  'task.needDir': 'Pick or type a project directory first',
  'task.needPrompt': 'Say something first',

  // 预览
  'preview.title': 'Page preview',
  'preview.portLabel': 'Local port (which port the dev server runs on)',
  'preview.open': 'Open preview',
  'preview.hint': 'Opens /p/device/port/ in a new tab; HMR does not work, just refresh manually.',
  'preview.badPort': 'Invalid port',

  // 连接 / 语音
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
  'feed.truncated': '更早的消息已省略 (历史过长)',
  'feed.toolRunning': '执行中…',
  'feed.toolNoOutput': '(无输出)',
  'feed.toolFailed': '工具执行失败',

  // 新任务
  'task.title': '新任务',
  'task.dirLabel': '项目目录',
  'task.dirPick': '选择目录',
  'task.dirPlaceholder': '绝对路径，如 /Users/me/dev/my-project',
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
 * 默认英文;浏览器语言是中文时自动切到中文简体;用户手动切过则以持久化的选择为准
 * (优先级：持久化 > 浏览器语言 > locale 默认值)。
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

/** 响应式翻译：读一次 locale signal 建立依赖，切语言时所有绑定自动重算。 */
export function t(key: MsgKey, params?: Record<string, string | number>): string {
  localeSignal();
  return i18n.t(key, params);
}

export const currentLocale = (): string => localeSignal();

/**
 * 界面语言 → 语音识别语种。
 *
 * Web Speech API 要的是完整 BCP 47 标签：光给 `en` 有的浏览器会拒识或退回系统默认，
 * 所以这里把界面用的短标签补成带地区的。加语言时在这里补一行。
 */
const SPEECH_LANG: Record<string, string> = {
  en: 'en-US',
  'zh-CN': 'zh-CN',
};

/** 语音识别用的语种，跟随当前界面语言。 */
export const speechLang = (): string => {
  const l = localeSignal();
  return SPEECH_LANG[l] ?? (l.includes('-') ? l : `${l}-${l.toUpperCase()}`);
};

/**
 * 可选语言。加一门语言就在这里加一项 + 补一份字典，界面 (下拉框) 自动跟着长出来。
 * label 用该语言自己的说法，不随当前界面语言变——这是语言选择器的通行做法。
 */
export const LOCALES: readonly { value: string; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'zh-CN', label: '简体中文' },
];

export function setLocale(locale: string): void {
  i18n.setLocale(locale);
}
