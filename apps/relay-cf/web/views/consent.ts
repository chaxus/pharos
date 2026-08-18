/**
 * One-time data notice, shown after sign-in and before anything else — the board, dispatch,
 * everything that would create or show data waits behind it. See app.ts for the gating.
 *
 * Deliberately not folded into loginView: login proves who you are, this is telling you what
 * happens to what you do next, and the two can end up on different schedules (GitHub sign-in
 * lands here from a redirect, the shared key doesn't) — keeping them separate views means
 * changing one's copy or trigger never risks the other.
 */
import { Div, View } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import type { Store } from '../store.ts';

export function consentView(store: Store) {
  return Div()
    .class('gate')
    .children(
      View('h2').text(() => t('consent.title')),
      View('p')
        .class('field-label')
        .text(() => t('consent.body')),
      View('r-button')
        .attr('type', 'primary')
        .text(() => t('consent.accept'))
        .on('click', () => store.acceptTos()),
    );
}
