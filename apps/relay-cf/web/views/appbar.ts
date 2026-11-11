/** Top bar: connection dot, language picker, repo link, theme switch. */
import { Div, View } from 'ranui/builder';
import { t, setLocale, LOCALES } from '../lib/i18n.ts';
import { primaryDevice } from '../session-derive.ts';
import type { Store } from '../store.ts';

const REPO_URL = 'https://github.com/chaxus/agents';

export function appbarView(store: Store) {
  return View('header')
    .class('appbar')
    .children(
      Div()
        .class('brand')
        .children(
          Div().class(() => (store.conn() ? 'dot online' : 'dot')),
          View('span').class('name').text('agents'),
        ),
      Div().class('spacer'),
      View('button')
        .class('icon-btn')
        .attr('type', 'button')
        .attr('title', () => t('nav.settings'))
        .attr('aria-label', () => t('nav.settings'))
        .text('⚙')
        .on('click', () => {
          store.setSettingsOpen(true);
          store.fleet.bindDevice(primaryDevice(store.devices()));
        }),
      // A select rather than a toggle button: a button only flips between two
      // languages and would need reworking for a third. Options come from
      // i18n's LOCALES, so adding a language is a one-line change there.
      View('r-select')
        .ref(store.refs.langSelect)
        .class('lang-select')
        .attr('trigger', 'click')
        .attr('title', () => t('nav.language'))
        .attr('aria-label', () => t('nav.language'))
        .on('change', (e) => {
          const v = (e as CustomEvent<{ value?: string }>).detail?.value;
          if (v) setLocale(v);
        })
        .children(...LOCALES.map((l) => View('r-option').attr('value', l.value).text(l.label))),
      View('a')
        .class('icon-btn')
        .attr('href', REPO_URL)
        .attr('target', '_blank')
        .attr('rel', 'noreferrer')
        .attr('title', () => t('nav.github'))
        .attr('aria-label', () => t('nav.github'))
        .children(View('r-icon').attr('name', 'github').attr('size', '18')),
      View('r-theme-switch'),
    );
}
