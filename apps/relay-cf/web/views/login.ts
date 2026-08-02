/** Login gate: one shared key, exchanged for an HttpOnly cookie. */
import { Div, View } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import type { Store } from '../store.ts';

export function loginView(store: Store) {
  return Div()
    .class('gate')
    .children(
      View('h2').text('tether'),
      View('label')
        .class('field-label')
        .text(() => t('login.label')),
      View('input')
        .ref(store.refs.loginKey)
        .attr('type', 'password')
        .attr('autocomplete', 'current-password')
        .attr('placeholder', () => t('login.placeholder'))
        .on('keydown', (e) => {
          if ((e as KeyboardEvent).key === 'Enter') void store.login();
        }),
      View('r-button')
        .attr('type', 'primary')
        .text(() => t('login.submit'))
        .on('click', () => void store.login()),
    );
}
