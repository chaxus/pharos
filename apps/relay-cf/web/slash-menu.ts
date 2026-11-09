/**
 * Slash-command completion state for the session composer.
 *
 * Kept out of the main store so store.ts stays under the file-size ratchet; the
 * menu only needs the message input ref and a way to fire a command.
 */
import { signal, type Ref } from 'ranui/builder';
import { matchCommands, type SlashCommand } from './lib/commands.ts';

export function createSlashMenu(msgInput: Ref<HTMLTextAreaElement>, sendSlash: (cmd: string) => void) {
  const [menu, setMenu] = signal<SlashCommand[]>([]);
  const [menuIdx, setMenuIdx] = signal<number>(0);

  /** Recompute candidates from the current input; collapses on its own when not a command. */
  function refreshMenu(): void {
    setMenu(matchCommands(msgInput.current?.value ?? ''));
    setMenuIdx(0);
  }

  /** Commands without arguments fire immediately; the rest prefill the composer. */
  function pickCommand(c: SlashCommand): void {
    const input = msgInput.current;
    setMenu([]);
    if (!input) return;
    if (c.takesArg) {
      input.value = `${c.name} `;
      input.focus();
    } else {
      input.value = '';
      input.dispatchEvent(new Event('input'));
      sendSlash(c.name);
    }
  }

  /** Arrow keys / Enter belong to the menu while it is open. Returns true if consumed. */
  function menuKeydown(e: KeyboardEvent): boolean {
    const list = menu();
    if (!list.length) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setMenuIdx((menuIdx() + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length);
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const picked = list[menuIdx()];
      if (picked) pickCommand(picked);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setMenu([]);
      return true;
    }
    return false;
  }

  return { menu, menuIdx, setMenu, refreshMenu, pickCommand, menuKeydown };
}
