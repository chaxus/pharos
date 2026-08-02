/**
 * Composition root: build the store, assemble the views, wire the few things
 * that have to be done imperatively after mount.
 *
 * State and actions live in store.ts; each screen lives under views/.
 * Protocol types come from packages/protocol; the relay is a CF Worker + DO.
 */
import { createRoot, Div, Show } from 'ranui/builder';
import message from 'ranui/message';
import { t, speechLang, currentLocale } from './lib/i18n.ts';
import { wireAutosize } from './lib/autosize.ts';
import { wireVoice, type VoiceError } from './lib/voice.ts';
import { createStore, type Store } from './store.ts';
import { appbarView } from './views/appbar.ts';
import { loginView } from './views/login.ts';
import { boardView } from './views/board.ts';
import { sessionView } from './views/session.ts';
import { taskView } from './views/task.ts';
import { previewView } from './views/preview.ts';
import { logsView } from './views/logs.ts';

/** r-select needs its value set without emitting `change` (that would re-set the locale on every load). */
interface SelectElement extends HTMLElement {
  selectOptionElement?: (el: Element | null, dispatch?: boolean) => void;
}

/** Things that can only be attached to real DOM nodes, after the tree is mounted. */
function wireImperativeBits(store: Store): void {
  const { refs } = store;

  wireAutosize(refs.msgInput.current);
  wireAutosize(refs.taskPrompt.current);

  const voiceOpts = {
    onError: (e: VoiceError) =>
      message?.error(e.kind === 'denied' ? t('voice.denied') : t('voice.error', { error: e.detail })),
    lang: speechLang,
  };
  wireVoice(refs.msgMic.current, refs.msgInput.current, voiceOpts);
  wireVoice(refs.taskMic.current, refs.taskPrompt.current, voiceOpts);

  const input = refs.msgInput.current;
  if (input) {
    input.addEventListener('input', () => store.refreshMenu());
    input.addEventListener('keydown', (e) => {
      if (store.menuKeydown(e)) return; // menu owns arrows/Enter while open
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) store.sendMsg();
    });
    // Collapse on blur, but a tick later so clicking a menu item still registers.
    input.addEventListener('blur', () => setTimeout(() => store.setMenu([]), 120));
  }

  // Reflect the active locale in the picker without dispatching `change`.
  const sel = refs.langSelect.current as SelectElement | null;
  if (sel) {
    const cur = currentLocale();
    const opt = Array.from(sel.querySelectorAll('r-option')).find((o) => o.getAttribute('value') === cur);
    sel.setAttribute('defaultValue', cur);
    sel.setAttribute('value', cur);
    sel.selectOptionElement?.(opt ?? null, false);
  }
}

export function mountApp(): void {
  const container = document.getElementById('app');
  if (!container) return;

  createRoot((dispose) => {
    const store = createStore();

    const root = Div()
      .class('app')
      .children(
        appbarView(store),
        Show({ when: () => !store.authed(), children: () => loginView(store) }),
        Show({ when: () => store.authed(), children: () => boardView(store) }),
        sessionView(store),
        taskView(store),
        previewView(store),
        logsView(store),
      );

    container.replaceChildren(root.build());
    wireImperativeBits(store);
    void store.restoreSession();

    return dispose;
  });
}
