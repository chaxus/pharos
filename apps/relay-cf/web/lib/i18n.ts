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
import { zhCN as zhCNRaw } from './i18n-zh.ts';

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
  'board.channels': 'Channels',
  'board.channelsHint': 'Work topics on the device (fleet/channels). Open Settings to edit.',
  'board.channelsOpen': 'Load channels',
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
  'settings.tzTitle': 'Time zone',
  'settings.tzHint': 'Quiet hours use this zone. Defaults to the phone’s system time zone.',
  'settings.tzUseSystem': 'Use system time zone',
  'task.modelLabel': 'Model',
  'task.modelDefault': 'Profile default',
  'settings.enableBrowserNotify': 'Allow browser notifications',
  'settings.enableWebPush': 'Enable Web Push (needs VAPID secrets)',
  'settings.pushOk': 'Web Push subscribed',
  'settings.pushNoVapid': 'Set VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY on the Worker first',
  'settings.pushError': 'Web Push subscribe failed',
  'settings.notifyUnsupported': 'Notifications are not available in this browser',
  'settings.notifyGranted': 'Notifications allowed',
  'settings.notifyDenied': 'Notifications blocked — check site settings',
  'settings.fleetTitle': 'Memory · Channels · Policies',
  'settings.fleetHint': 'Editing files on {name}',
  'settings.fleetNoDevice': 'Connect a device to edit fleet Markdown.',
  'settings.fleetSave': 'Save to device',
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

const zhCN = zhCNRaw as Record<MsgKey, string>;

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
