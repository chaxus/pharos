/**
 * Session layer: message feed, status bar, slash completion and the composer.
 *
 * The layer is toggled with `display` rather than mounted/unmounted, because
 * voice input and textarea auto-grow are wired imperatively after mount and
 * `Show` would throw those elements away.
 */
import { Div, View, For } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import { truncate } from '../lib/format.ts';
import { WORKING_KEY } from '../lib/status.ts';
import { feedItem } from './feed.ts';
import { backButton, layerDisplay } from './common.ts';
import type { Store, FeedItem } from '../store.ts';
import type { SlashCommand } from '../lib/commands.ts';

/** Quick chips so phone users don't have to type the common commands. */
const SLASH_CHIPS = ['/usage', '/model', '/context', '/compact'] as const;

function slashMenu(store: Store) {
  const { menu, menuIdx, pickCommand } = store;
  return Div()
    .class(() => (menu().length ? 'slash-menu show' : 'slash-menu'))
    .children(
      For<SlashCommand>({
        each: () => menu(),
        key: (c) => c.name,
        render: (c) =>
          Div()
            .class(() => (menu()[menuIdx()]?.name === c.name ? 'slash-item active' : 'slash-item'))
            // mousedown, not click: the textarea blurs first on click and the
            // menu would already be gone by the time the click lands.
            .on('mousedown', (e) => {
              e.preventDefault();
              pickCommand(c);
            })
            .children(
              View('span').class('cmd').text(c.name),
              View('span')
                .class('desc')
                .text(() => t(c.descKey)),
            ),
      }),
    );
}

export function sessionView(store: Store) {
  const { sess, feed, working, refs } = store;
  return Div()
    .class('layer')
    .style(
      'display',
      layerDisplay(() => !!sess()),
    )
    .children(
      Div()
        .class('bar')
        .children(
          backButton(() => store.closeSession()),
          Div()
            .class('info')
            .children(
              Div()
                .class('title')
                .text(() => sess()?.title || t('session.untitled')),
              Div()
                .class('sub')
                .text(() => {
                  const s = sess();
                  return s
                    ? `${store.deviceName(s.deviceId)} · ${truncate(s.cwd, { length: 34, position: 'start' })}`
                    : '';
                }),
            ),
          Div().class('spacer'),
          View('r-button')
            .attr('type', 'warning')
            .text(() => t('action.stop'))
            .on('click', () => store.stopSession()),
        ),
      Div()
        .class('feed')
        .ref(refs.feed)
        .children(For<FeedItem>({ each: () => feed(), key: (i) => i.k, render: (i) => feedItem(store, i) })),
      Div()
        .class(() => {
          const w = working();
          return w ? (w === 'offline' || w === 'perm' ? 'working show warn' : 'working show') : 'working';
        })
        .children(
          // Same status-dot primitive as the board: amber for "needs you or the
          // link is down", the accent pulse for "it is working".
          Div().class(() => {
            const w = working();
            return `dot ${w === 'perm' || w === 'offline' ? 'waiting' : 'running'}`;
          }),
          View('span').text(() => {
            const w = working();
            return w ? t(WORKING_KEY[w]) : '';
          }),
        ),
      // Positioning context for the completion menu. It cannot live inside
      // .slash-bar: that has overflow-x:auto, which clips absolutely
      // positioned children (the menu rendered fine but stayed invisible).
      Div()
        .class('composer-area')
        .children(
          slashMenu(store),
          Div()
            .class('slash-bar')
            .children(
              ...SLASH_CHIPS.map((c) =>
                View('button')
                  .class('chip')
                  .text(c)
                  .on('click', () => store.sendSlash(c)),
              ),
            ),
          Div()
            .class('composer')
            .children(
              View('textarea')
                .ref(refs.msgInput)
                .attr('placeholder', () => t('composer.placeholder'))
                .attr('rows', '1'),
              View('button').ref(refs.msgMic).class('mic').text('🎤'),
              View('r-button')
                .attr('type', 'primary')
                .text(() => t('action.send'))
                .on('click', () => store.sendMsg()),
            ),
        ),
    );
}
