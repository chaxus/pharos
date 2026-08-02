/** Device board: one card per machine, one row per session. */
import { Div, View, For, Show } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import { formatRelative, truncate } from '../lib/format.ts';
import { statusText } from '../lib/status.ts';
import type { Store } from '../store.ts';
import type { DeviceSummary, SessionSummary } from '@alixex/tether-protocol';

function sessionRow(store: Store, s: SessionSummary) {
  // A button, not a clickable div: the row is the primary way into a session,
  // so it has to be reachable by keyboard and announced as an action.
  return View('button')
    .class('sess')
    .on('click', () => store.openSession(s))
    .children(
      Div().class(`dot ${s.status}`),
      Div()
        .class('t')
        .children(
          Div()
            .class('title')
            .text(() => s.title || t('session.untitled')),
          Div()
            .class('sub')
            .text(
              () =>
                `${statusText(s.status)} · ${truncate(s.cwd, { length: 34, position: 'start' })} · ${formatRelative(
                  s.updatedAt,
                  { style: 'compact' },
                )}`,
            ),
        ),
      ...(s.status === 'waiting'
        ? [
            Div()
              .class('badge')
              .text(() => t('board.needApproval')),
          ]
        : []),
    );
}

function deviceCard(store: Store, d: DeviceSummary) {
  return Div()
    .class('card')
    .children(
      Div()
        .class('card-hd')
        .children(
          Div().class(d.online ? 'dot online' : 'dot'),
          Div().class('name').text(d.name),
          Div().class('spacer'),
          View('r-button')
            .text(() => t('action.logs'))
            .on('click', () => store.logs.open(d)),
          View('r-button')
            .text(() => t('action.preview'))
            .on('click', () => store.openPreview(d)),
          View('r-button')
            .attr('type', 'primary')
            .text(() => t('action.newTask'))
            .on('click', () => store.openTask(d)),
        ),
      ...(d.sessions.length === 0
        ? [
            Div()
              .class('empty')
              .text(() => t('board.noSession')),
          ]
        : []),
      ...d.sessions.map((s) => sessionRow(store, s)),
    );
}

export function boardView(store: Store) {
  return View('main')
    .class('board')
    .children(
      For<DeviceSummary>({
        each: () => store.devices(),
        key: (d) => d.id,
        render: (d) => deviceCard(store, d),
      }),
      Show({
        when: () => store.devices().length === 0,
        children: () =>
          Div()
            .class('empty big')
            .text(() => t('board.noDevice')),
      }),
    );
}
