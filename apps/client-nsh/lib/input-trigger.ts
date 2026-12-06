/**
 * `/` slash command and `@` workspace file mention trigger detection
 * (inspired by deepseek-harness `ui-input-trigger` + `ui-commands`).
 */

export interface TriggerSuggestion {
  kind: 'slash' | 'file';
  label: string;
  description: string;
  insertText: string;
}

export const SLASH_COMMANDS: readonly { cmd: string; desc: string }[] = [
  { cmd: '/usage', desc: 'Show quota and token usage' },
  { cmd: '/context', desc: 'Inspect current context window' },
  { cmd: '/compact', desc: 'Compact conversation history' },
  { cmd: '/model', desc: 'Switch or inspect active model' },
  { cmd: '/clear', desc: 'Clear current conversation' },
  { cmd: '/status', desc: 'Check session status' },
];

export interface ActiveTrigger {
  kind: 'slash' | 'file';
  query: string;
  replaceStart: number;
}

/** Detect an active `/` command or `@` file mention at the end of `draft`. */
export function detectInputTrigger(draft: string): ActiveTrigger | null {
  if (!draft) return null;
  if (draft.startsWith('/') && !draft.includes(' ')) {
    return { kind: 'slash', query: draft.slice(1).toLowerCase(), replaceStart: 0 };
  }
  const match = draft.match(/(?:^|\s)@([^\s@]*)$/);
  if (match) {
    const query = (match[1] ?? '').toLowerCase();
    const atIndex = draft.lastIndexOf('@');
    return { kind: 'file', query, replaceStart: atIndex };
  }
  return null;
}

/** Build filtered suggestions for the active trigger. */
export function getTriggerSuggestions(
  trigger: ActiveTrigger | null,
  fileNames: readonly string[],
): TriggerSuggestion[] {
  if (!trigger) return [];
  if (trigger.kind === 'slash') {
    return SLASH_COMMANDS.filter((c) => c.cmd.slice(1).startsWith(trigger.query))
      .slice(0, 6)
      .map((c) => ({
        kind: 'slash',
        label: c.cmd,
        description: c.desc,
        insertText: c.cmd,
      }));
  }
  return fileNames
    .filter((f) => f.toLowerCase().includes(trigger.query))
    .slice(0, 8)
    .map((f) => ({
      kind: 'file',
      label: `@${f}`,
      description: 'Workspace file',
      insertText: `@${f} `,
    }));
}

/** Apply a chosen suggestion to the current draft text. */
export function applyTriggerSuggestion(draft: string, trigger: ActiveTrigger, insertText: string): string {
  return draft.slice(0, trigger.replaceStart) + insertText;
}
