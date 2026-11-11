/**
 * Composition root: build the store, assemble the views, wire the few things
 * that have to be done imperatively after mount.
 *
 * State and actions live in store.ts; each screen lives under views/.
 * Protocol types come from packages/protocol; the relay is a CF Worker + DO.
 */
import { createRoot, Div, Show } from 'ranui/builder';
import message from 'ranui/message';
import { autosizeTextarea, createSpeechRecognizer, type SpeechError } from 'ranuts/utils';
import { t, speechLang, currentLocale } from './lib/i18n.ts';
import { createStore, type Store } from './store.ts';
import { appbarView } from './views/appbar.ts';
import { loginView } from './views/login.ts';
import { consentView } from './views/consent.ts';
import { linkView } from './views/link.ts';
import { boardView } from './views/board.ts';
import { sessionView } from './views/session.ts';
import { taskView } from './views/task.ts';
import { previewView } from './views/preview.ts';
import { logsView } from './views/logs.ts';
import { settingsView } from './views/settings.ts';

/** r-select needs its value set without emitting `change` (that would re-set the locale on every load). */
interface SelectElement extends HTMLElement {
  selectOptionElement?: (el: Element | null, dispatch?: boolean) => void;
}

/**
 * Dictation: a microphone button that fills a textarea.
 *
 * Text is appended rather than replacing what is already typed, and the button hides itself
 * where the platform has no speech recognition. `noSpeech` and `aborted` are routine — a
 * pause, or the second tap that ends the capture — so only real failures get a toast.
 */
function wireVoice(button: HTMLElement | null, input: HTMLTextAreaElement | null): void {
  if (!button || !input) return;
  let base = '';
  const mic = createSpeechRecognizer({
    lang: speechLang,
    onStart: () => {
      base = input.value ? input.value.replace(/\s*$/, '') + ' ' : '';
      button.classList.add('rec');
    },
    onResult: (transcript) => {
      input.value = base + transcript;
      input.dispatchEvent(new Event('input')); // let autosize grow the box
    },
    onError: (e: SpeechError) => {
      if (e.kind === 'denied') message?.error(t('voice.denied'));
      else if (e.kind === 'failed') message?.error(t('voice.error', { error: e.detail }));
    },
    onEnd: () => {
      button.classList.remove('rec');
      input.focus();
    },
  });
  if (!mic.supported) {
    button.style.display = 'none';
    return;
  }
  button.addEventListener('click', () => mic.toggle());
}

/** Things that can only be attached to real DOM nodes, after the tree is mounted. */
function wireImperativeBits(store: Store): void {
  const { refs } = store;

  if (refs.msgInput.current) autosizeTextarea(refs.msgInput.current);
  if (refs.taskPrompt.current) autosizeTextarea(refs.taskPrompt.current);

  wireVoice(refs.msgMic.current, refs.msgInput.current);
  wireVoice(refs.taskMic.current, refs.taskPrompt.current);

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
        Show({ when: () => store.authed() && !store.tosAccepted(), children: () => consentView(store) }),
        Show({
          when: () => store.authed() && store.tosAccepted() && store.isLinkRoute,
          children: () => linkView(store),
        }),
        Show({
          when: () => store.authed() && store.tosAccepted() && !store.isLinkRoute,
          children: () => boardView(store),
        }),
        sessionView(store),
        taskView(store),
        previewView(store),
        logsView(store),
        settingsView(store),
      );

    container.replaceChildren(root.build());
    wireImperativeBits(store);
    void store.loadConfig();
    void store.restoreSession();

    return dispose;
  });
}
