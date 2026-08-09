/**
 * Login gate: one shared key by default, exchanged for an HttpOnly cookie.
 *
 * GitHub sign-in only appears when the deployment has one wired up — `store.githubAuthUrl()`
 * comes from `/api/config`, which is null on every fork that hasn't configured a shared
 * identity service. A button that led nowhere useful would be worse than no button.
 */
import { Div, View, Show } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import type { Store } from '../store.ts';

export function loginView(store: Store) {
  return Div()
    .class('gate')
    .children(
      View('h2').text('agents'),
      Show({
        when: () => !!store.githubAuthUrl(),
        children: () =>
          Div().children(
            View('r-button')
              .attr('type', 'primary')
              .text(() => t('login.github'))
              .on('click', () => store.loginWithGithub()),
            View('p').class('field-label').text(() => t('login.or')),
          ),
      }),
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
