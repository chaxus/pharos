/**
 * Device pairing approval — `/link?code=WXYZ-1234`, opened from `agents login`.
 *
 * Reuses the `.gate` layout from loginView/consentView on purpose: same shape (centered card,
 * one primary action), so the three screens someone sees before ever reaching the board read
 * as one family, not three different products bolted together.
 */
import { Div, View, Show } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import type { Store } from '../store.ts';

export function linkView(store: Store) {
  return Div()
    .class('gate')
    .children(
      View('h2').text(() => t('link.title')),

      Show({
        when: () => store.pairingStatus() === 'loading',
        children: () =>
          View('p')
            .class('field-label')
            .text(() => t('link.loading')),
      }),

      Show({
        when: () => store.pairingStatus() === 'ready' || store.pairingStatus() === 'deciding',
        children: () =>
          Div().children(
            View('p')
              .class('field-label')
              .text(() => t('link.device', { name: store.pairingInfo()?.deviceName ?? '' })),
            View('p')
              .class('field-label')
              .text(() => t('link.origin', { ip: store.pairingInfo()?.originIp ?? t('link.originUnknown') })),
            View('p')
              .class('field-label')
              .text(() => t('link.warning')),
            Div()
              .class('link-actions')
              .children(
                View('r-button')
                  .attr('type', 'primary')
                  .boolAttr('disabled', () => store.pairingStatus() === 'deciding')
                  .text(() => t('action.allow'))
                  .on('click', () => void store.decideLinkPairing(true)),
                View('r-button')
                  .boolAttr('disabled', () => store.pairingStatus() === 'deciding')
                  .text(() => t('action.deny'))
                  .on('click', () => void store.decideLinkPairing(false)),
              ),
          ),
      }),

      Show({
        when: () => store.pairingStatus() === 'approved',
        children: () =>
          View('p')
            .class('field-label')
            .text(() => t('link.approved')),
      }),
      Show({
        when: () => store.pairingStatus() === 'denied',
        children: () =>
          View('p')
            .class('field-label')
            .text(() => t('link.denied')),
      }),
      Show({
        when: () => store.pairingStatus() === 'error',
        children: () =>
          View('p')
            .class('field-label')
            .text(() => store.pairingError()),
      }),
    );
}
