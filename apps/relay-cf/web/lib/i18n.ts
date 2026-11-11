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
  'app.name': 'agents',
  'nav.github': 'GitHub repository',
  'nav.language': 'Switch language',
  'nav.settings': 'Settings',
  'action.back': '‹ Back',
  'action.stop': 'Stop',
  'action.send': 'Send',
  'action.preview': 'Preview',
  'action.newTask': 'New goal',
  'action.logs': 'Logs',
  'action.allow': 'Allow',
  'action.deny': 'Deny',
  'action.voice': '🎤 Voice input',
  'choice.ignore': 'You decide',
  'choice.ignoreHint': 'Not a rejection — the agent picks using its own judgment.',
  'choice.typeHint': 'Or type A / B / 1 in the composer and send.',
  'choice.recommended': 'Recommended: {rec}',
  'choice.recommendedShort': 'Recommended',

  // Login
  'login.label': 'Access key (the AGENTS_KEY you set when deploying)',
  'login.placeholder': 'Key',
  'login.submit': 'Enter',
  'login.wrongKey': 'Wrong key',
  'login.or': 'or',
  'login.github': 'Sign in with GitHub',
  'login.google': 'Sign in with Google',

  // Consent gate — shown once per browser, before any data is sent
  'consent.title': 'Before you continue',
  'consent.body':
    'This deployment stores your session history — the commands run and the agent’s replies — on its server, so you can pick up a session from a different device. It is kept isolated to your account: no other account on this deployment can read it. Deleting your account deletes it for good, immediately. There is no separate backup — if the deployment’s storage is lost, this history is lost with it.',
  'consent.accept': 'I understand, continue',

  // Device pairing approval — reached via /link?code=..., opened from `agents login`
  'link.title': 'Approve this device?',
  'link.loading': 'Loading…',
  'link.device': 'Device: {name}',
  'link.origin': 'Requested from: {ip}',
  'link.originUnknown': 'unknown',
  'link.warning':
    'Only approve this if you just ran `agents login` yourself, on the device named above. If you didn’t, deny it.',
  'link.approved': 'Approved — you can close this page and go back to your device.',
  'link.denied': 'Denied.',
  'link.notFound': 'This code doesn’t exist, was already used, or has expired.',
  'link.tooMany': 'Too many attempts from here — try again in a few minutes.',
  'link.error': 'Something went wrong. Try opening the link again.',

  // Board
  'board.noDevice': 'No devices yet. Run the CLI once on each machine to connect it.',
  'board.noSession': 'No sessions',
  'board.needApproval': 'Needs you',
  'board.inboxTitle': 'Needs you',
  'board.inboxCount': '{n}',
  'board.kindChoice': 'Decision',
  'board.kindApproval': 'Approval',
  'board.machines': 'Machines',
  'board.contract': 'Decisions and results come to you. Everything else stays with the team.',
  'board.greetLate': 'Still up?',
  'board.greetMorning': 'Good morning',
  'board.greetAfternoon': 'Good afternoon',
  'board.greetEvening': 'Good evening',
  'board.goalOn': 'Dispatches to {name} (pick another machine below if needed).',
  'session.untitled': '(session)',

  // Session status
  'status.running': 'Running',
  'status.waiting': 'Needs you',
  'status.done': 'Done',
  'status.error': 'Error',
  'status.interrupted': 'Stopped',

  // Status bar
  'working.sent': 'Sent, waiting for the device…',
  'working.run': 'Working…',
  'working.perm': 'Waiting for your approval (see the card above)',
  'working.choice': 'Waiting for your decision (see the card above)',
  'working.offline': 'Disconnected, reconnecting…',

  // Session feed
  'feed.permRequest': 'Wants to use {tool}',
  'feed.permAllowed': '✓ Allowed',
  'feed.permDenied': '✕ Denied',
  'feed.stopped': 'Stopped',
  'feed.failed': 'Error: {detail}',
  'feed.done': '✓ Done',
  'feed.resultFailed': '✕ Failed',
  'feed.thinking': 'Thinking',
  'feed.permWaiting': 'Waiting on you: {tool}',
  'feed.choiceWaiting': 'Waiting on you: {question}',
  'feed.choiceAnswered': 'Decision answered · {question}',
  // The approval takes over the composer; see views/session.ts for why.
  'approval.headline': 'Approve {tool}?',
  'plan.title': 'Plan',
  'plan.completed': '{n} completed',
  'plan.inProgress': '{n} in progress',
  'plan.pending': '{n} pending',
  'queue.title': '{n} queued',
  'stats.cacheHit': '{pct}% cached',
  'composer.placeholder': 'Continue the conversation…',
  'feed.truncated': 'Earlier messages omitted (history too long)',
  'feed.toolRunning': 'Running…',
  'feed.toolNoOutput': '(no output)',
  'feed.toolFailed': 'Tool failed',
  'feed.empty': 'When the team needs you, the card appears above the input.',
  'feed.modeQuiet': 'Quiet feed',
  'feed.modeFull': 'Full transcript',
  'notify.titleDecision': 'Needs your call',
  'notify.titleApproval': 'Needs approval',
  'notify.titleResult': 'Result',
  'settings.title': 'Settings',
  'settings.sub': 'Interruption budget and autonomy',
  'settings.notifyTitle': 'Notifications',
  'settings.notifyHint':
    'When this tab is in the background, only the kinds you allow can ring the phone. Web Push comes next.',
  'settings.kindDecision': 'Decisions',
  'settings.kindApproval': 'Tool approvals',
  'settings.kindResult': 'Turn results',
  'settings.quietTitle': 'Quiet hours',
  'settings.quietOff': 'Off',
  'settings.quiet2208': '22:00 – 08:00',
  'settings.quiet2307': '23:00 – 07:00',
  'settings.quiet0009': '00:00 – 09:00',
  'settings.enableBrowserNotify': 'Allow browser notifications',
  'settings.notifyUnsupported': 'Notifications are not available in this browser',
  'settings.notifyGranted': 'Notifications allowed',
  'settings.notifyDenied': 'Notifications blocked — check site settings',
  'settings.feedTitle': 'Session feed',
  'settings.feedQuiet': 'Default to quiet feed (results & decisions)',
  'settings.feedQuietHint': 'Hides thinking and tool noise until you switch to full transcript.',
  'settings.autoTitle': 'Autonomy levels',
  'settings.autoHint':
    'Set on the device with agents fleet-init / fleet/config.json. The console explains the three levels:',
  'settings.autoOnboarding': 'Onboarding',
  'settings.autoOnboardingDetail': 'Self-generated work waits for you; the judge only shadows.',
  'settings.autoAssisted': 'Assisted',
  'settings.autoAssistedDetail': 'Business recommendations may auto-answer; gate cards never do.',
  'settings.autoAutonomous': 'Autonomous',
  'settings.autoAutonomousDetail': 'Self-generated tasks run; risky steps still come as decisions.',

  // New goal / task
  'task.title': 'New goal',
  'task.harnessLabel': 'Agent',
  'task.harnessPick': 'Pick an agent first',
  'task.harnessHint': 'No default — Claude Code, Codex, OpenCode… must be chosen before dispatch.',
  'task.harnessDefault': 'Claude Code',
  'task.needHarness': 'Pick an agent first',
  'task.dirLabel': 'Project directory',
  'task.dirPick': 'Pick a directory',
  'task.dirPlaceholder': 'Absolute path, e.g. /Users/me/dev/my-project',
  'task.dirOther': 'Or type another absolute path',
  'task.profileLabel': 'Provider',
  'task.profileDefault': "This machine's default",
  'task.promptLabel': 'One sentence',
  'task.promptPlaceholder': 'What should the team do?',
  'task.submit': 'Dispatch',
  'task.asGoal': 'Fleet goal (dispatcher breaks it down)',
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

  // Logs and token usage
  'logs.title': 'Logs & tokens',
  'logs.tabUsage': 'Tokens',
  'logs.tabLogs': 'Sessions',
  'logs.days': '{days}d',
  'logs.totalIn': 'Input',
  'logs.totalOut': 'Output',
  'logs.totalCache': 'Cache read',
  'logs.sessionCount': '{n} sessions',
  'logs.noUsage': 'No token usage in this window.',
  'logs.noLogs': 'No sessions recorded on this device.',
  'logs.loading': 'Reading from the device…',
  'logs.exporting': 'Exporting… {pct}%',
  'logs.exported': 'Exported',
  'logs.md': 'Markdown',
  'logs.jsonl': 'Raw',
  'logs.exportCsv': 'Export CSV',
  'logs.viaAgents': 'via agents',
  'logs.partial': 'The device capped its scan, so these totals are a floor, not a full count.',
  'logs.tokensOnly':
    "Counts come from the agent's own transcripts on the device, covering every session on that machine — including ones you ran locally. Tokens only: a transcript records usage but not price.",
};

export type MsgKey = keyof typeof en;

const zhCN: Record<MsgKey, string> = {
  // Top bar / shared
  'app.name': 'agents',
  'nav.github': 'GitHub 仓库',
  'nav.language': '切换语言',
  'nav.settings': '设置',
  'action.back': '‹ 返回',
  'action.stop': '停止',
  'action.send': '发送',
  'action.preview': '预览',
  'action.newTask': '新目标',
  'action.logs': '日志',
  'action.allow': '允许',
  'action.deny': '拒绝',
  'action.voice': '🎤 语音输入',
  'choice.ignore': '你来定',
  'choice.ignoreHint': '不是拒绝——交给 agent 按自己的判断处理。',
  'choice.typeHint': '也可以在输入框打 A / B / 1 后发送。',
  'choice.recommended': '建议：{rec}',
  'choice.recommendedShort': '建议',

  // Login
  'login.label': '访问密钥（部署时设置的 AGENTS_KEY）',
  'login.placeholder': '密钥',
  'login.submit': '进入',
  'login.wrongKey': '密钥不对',
  'login.or': '或',
  'login.github': '用 GitHub 登录',
  'login.google': '用 Google 登录',

  // Consent gate — 每个浏览器只弹一次,在发送任何数据之前
  'consent.title': '开始之前',
  'consent.body':
    '这个部署会把你的会话历史(执行过的命令、agent 的回复)存在服务器上,这样你换一台设备也能接着看。它只对你自己的账号可见,这个部署上的其他账号读不到。注销账号会立刻真删这份数据。没有额外的备份——如果这个部署的存储丢了,这份历史也会一起丢。',
  'consent.accept': '我知道了,继续',

  // 设备配对批准 —— 通过 /link?code=... 打开,入口是 `agents login`
  'link.title': '批准这台设备?',
  'link.loading': '加载中…',
  'link.device': '设备:{name}',
  'link.origin': '发起于:{ip}',
  'link.originUnknown': '未知',
  'link.warning': '只有你自己刚在上面这台设备上运行过 `agents login`,才应该批准。不是你自己发起的,请拒绝。',
  'link.approved': '已批准 —— 可以关闭这个页面,回去看你的设备了。',
  'link.denied': '已拒绝。',
  'link.notFound': '这个码不存在、已经用过,或者已经过期了。',
  'link.tooMany': '这里尝试太多次了,过几分钟再试。',
  'link.error': '出错了,试着重新打开这个链接。',

  // Board
  'board.noDevice': '还没有设备。在每台 Mac 上跑一次 CLI 即可接入。',
  'board.noSession': '暂无会话',
  'board.needApproval': '需要你',
  'board.inboxTitle': '需要你',
  'board.inboxCount': '{n}',
  'board.kindChoice': '决策',
  'board.kindApproval': '批准',
  'board.machines': '机器',
  'board.contract': '结果和决策会找你；其余的事留在团队里。',
  'board.greetLate': '还没睡？',
  'board.greetMorning': '早上好',
  'board.greetAfternoon': '下午好',
  'board.greetEvening': '晚上好',
  'board.goalOn': '将派到 {name}（需要换机器可在下方选）。',
  'session.untitled': '(会话)',

  // Session status
  'status.running': '运行中',
  'status.waiting': '需要你',
  'status.done': '完成',
  'status.error': '出错',
  'status.interrupted': '已停止',

  // Status bar
  'working.sent': '已发送，等待设备响应…',
  'working.run': '正在执行…',
  'working.perm': '等待你批准（见上方卡片）',
  'working.choice': '等待你决策（见上方卡片）',
  'working.offline': '连接断开，重连中…',

  // Session feed
  'feed.permRequest': '请求使用 {tool}',
  'feed.permAllowed': '✓ 已允许',
  'feed.permDenied': '✕ 已拒绝',
  'feed.stopped': '已停止',
  'feed.failed': '出错:{detail}',
  'feed.done': '✓ 完成',
  'feed.resultFailed': '✕ 失败',
  'feed.thinking': '思考中',
  'feed.permWaiting': '等你决定：{tool}',
  'feed.choiceWaiting': '等你决定：{question}',
  'feed.choiceAnswered': '已决策 · {question}',
  'approval.headline': '允许使用 {tool}？',
  'plan.title': '计划',
  'plan.completed': '{n} 已完成',
  'plan.inProgress': '{n} 进行中',
  'plan.pending': '{n} 待办',
  'queue.title': '{n} 条排队',
  'stats.cacheHit': '缓存命中 {pct}%',
  'composer.placeholder': '继续对话…',
  'feed.truncated': '更早的消息已省略 (历史过长)',
  'feed.toolRunning': '执行中…',
  'feed.toolNoOutput': '(无输出)',
  'feed.toolFailed': '工具执行失败',
  'feed.empty': '团队需要你时，卡片会出现在输入框上方。',
  'feed.modeQuiet': '安静信息流',
  'feed.modeFull': '完整转录',
  'notify.titleDecision': '需要你拍板',
  'notify.titleApproval': '需要批准',
  'notify.titleResult': '结果',
  'settings.title': '设置',
  'settings.sub': '打断预算与自治',
  'settings.notifyTitle': '通知',
  'settings.notifyHint': '标签页在后台时，只有你允许的种类会响铃。Web Push 下一步再接。',
  'settings.kindDecision': '决策',
  'settings.kindApproval': '工具批准',
  'settings.kindResult': '回合结果',
  'settings.quietTitle': '免打扰时段',
  'settings.quietOff': '关闭',
  'settings.quiet2208': '22:00 – 08:00',
  'settings.quiet2307': '23:00 – 07:00',
  'settings.quiet0009': '00:00 – 09:00',
  'settings.enableBrowserNotify': '允许浏览器通知',
  'settings.notifyUnsupported': '当前浏览器不支持通知',
  'settings.notifyGranted': '已允许通知',
  'settings.notifyDenied': '通知被拒绝——请检查站点权限',
  'settings.feedTitle': '会话信息流',
  'settings.feedQuiet': '默认安静信息流（只要结果与决策）',
  'settings.feedQuietHint': '隐藏思考与工具噪声，需要时再切完整转录。',
  'settings.autoTitle': '自治档位',
  'settings.autoHint': '在设备上用 agents fleet-init / fleet/config.json 设置。控制台说明三档含义：',
  'settings.autoOnboarding': 'Onboarding',
  'settings.autoOnboardingDetail': '自产任务等你批；judge 只旁观。',
  'settings.autoAssisted': 'Assisted',
  'settings.autoAssistedDetail': '业务卡可跟推荐自动答；门禁卡永不自动。',
  'settings.autoAutonomous': 'Autonomous',
  'settings.autoAutonomousDetail': '自产任务直接跑；风险步骤仍以决策找你。',

  // New goal / task
  'task.title': '新目标',
  'task.harnessLabel': 'Agent',
  'task.harnessPick': '先选一个 agent',
  'task.harnessHint': '无默认——Claude Code、Codex、OpenCode… 必须先选再派活。',
  'task.harnessDefault': 'Claude Code',
  'task.needHarness': '先选一个 agent',
  'task.dirLabel': '项目目录',
  'task.dirPick': '选择目录',
  'task.dirPlaceholder': '绝对路径，如 /Users/me/dev/my-project',
  'task.dirOther': '或输入其它绝对路径',
  'task.profileLabel': '模型来源',
  'task.profileDefault': '本机默认',
  'task.promptLabel': '一句话',
  'task.promptPlaceholder': '让团队做什么？',
  'task.submit': '派活',
  'task.asGoal': '团队目标（由 dispatcher 拆解）',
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

  // Logs and token usage
  'logs.title': '日志与 token',
  'logs.tabUsage': 'token 用量',
  'logs.tabLogs': '会话',
  'logs.days': '{days} 天',
  'logs.totalIn': '输入',
  'logs.totalOut': '输出',
  'logs.totalCache': '缓存读取',
  'logs.sessionCount': '{n} 个会话',
  'logs.noUsage': '这个时间段内没有 token 消耗。',
  'logs.noLogs': '这台设备上没有会话记录。',
  'logs.loading': '正在从设备读取…',
  'logs.exporting': '导出中… {pct}%',
  'logs.exported': '已导出',
  'logs.md': 'Markdown',
  'logs.jsonl': '原始',
  'logs.exportCsv': '导出 CSV',
  'logs.viaAgents': '经 agents',
  'logs.partial': '设备对扫描做了截断，这里的合计是下限而非全量。',
  'logs.tokensOnly':
    '数据来自设备上 agent 自己的 transcript，覆盖这台机器上的全部会话——包括你在本地直接跑的。只统计 token：transcript 记录用量但不记录价格。',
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
  storageKey: 'agents-locale',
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
