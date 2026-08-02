/**
 * 会话里可用的斜杠命令。
 *
 * Agent SDK 会把 prompt 里的斜杠命令当命令处理(实测 /usage /model 返回真实输出),
 * 所以这里只需要给出清单和说明,发送走的还是普通 task.msg。
 *
 * descKey 指向 lib/i18n.ts 里的文案键——命令名本身不翻译(它是要照原样发出去的)。
 */
import type { MsgKey } from './i18n.ts';

export interface SlashCommand {
  name: string;
  descKey: MsgKey;
  /** 需要参数的命令:选中后只补进输入框、不直接发送,等用户把参数打完。 */
  takesArg?: boolean;
}

export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: '/usage', descKey: 'cmd.usage' },
  { name: '/context', descKey: 'cmd.context' },
  { name: '/model', descKey: 'cmd.model', takesArg: true },
  { name: '/cost', descKey: 'cmd.cost' },
  { name: '/compact', descKey: 'cmd.compact' },
  { name: '/status', descKey: 'cmd.status' },
  { name: '/review', descKey: 'cmd.review' },
  { name: '/init', descKey: 'cmd.init' },
  { name: '/clear', descKey: 'cmd.clear' },
];

/**
 * 按输入过滤候选。只在"整个输入就是第一个词"时才补全——
 * 已经打到参数了(如 `/model opus`)就不该再弹菜单挡着。
 */
export function matchCommands(input: string): SlashCommand[] {
  if (!input.startsWith('/')) return [];
  // 出现任何空白就说明已经在打参数了(哪怕只是刚敲下的那个空格),这时菜单该让位
  if (/\s/.test(input)) return [];
  const q = input.toLowerCase();
  return SLASH_COMMANDS.filter((c) => c.name.startsWith(q));
}
