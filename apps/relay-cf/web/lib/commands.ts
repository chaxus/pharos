/**
 * Slash commands available inside a session.
 *
 * The Agent SDK interprets slash commands found in a prompt (verified: /usage
 * and /model return real output), so all this module owns is the list and the
 * wording — sending still goes through a plain task.msg.
 *
 * descKey points into lib/i18n.ts. The command name itself is never
 * translated: it goes out verbatim.
 */
import type { MsgKey } from './i18n.ts';

export interface SlashCommand {
  name: string;
  descKey: MsgKey;
  /** Takes an argument: picking it prefills the composer instead of sending. */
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
 * Candidates for the current input. Completion only applies while the input is
 * still just the command word — once arguments are being typed (`/model opus`)
 * the menu has to get out of the way.
 */
export function matchCommands(input: string): SlashCommand[] {
  if (!input.startsWith('/')) return [];
  // Any whitespace means arguments have started, even a lone trailing space.
  if (/\s/.test(input)) return [];
  const q = input.toLowerCase();
  return SLASH_COMMANDS.filter((c) => c.name.startsWith(q));
}
