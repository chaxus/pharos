/** Device board: needs-you inbox first (inline answers), then one card per machine. */
import { Div, View, For, Show } from 'ranui/builder';
import { t, type MsgKey } from '../lib/i18n.ts';
import { formatRelative, truncate } from '../lib/format.ts';
import { statusText } from '../lib/status.ts';
import {
  isRecommendedOption,
  needsYouInbox,
  needsYouKind,
  type NeedsYouItem,
  type NeedsYouKind,
} from '../session-derive.ts';
import type { Store } from '../store.ts';
import type { DeviceSummary, SessionSummary } from '@alixex/agents-protocol';

function openFromSummary(store: Store, s: SessionSummary): void {
  store.openSession({
    sessionId: s.sessionId,
    deviceId: s.deviceId,
    cwd: s.cwd,
    title: s.title,
    ...(s.harness ? { harness: s.harness } : {}),
  });
}

const KIND_LABEL: Record<NeedsYouKind, MsgKey> = {
  choice: 'board.kindChoice',
  approval: 'board.kindApproval',
  waiting: 'board.needApproval',
};

function kindBadge(kind: NeedsYouKind) {
  return Div()
    .class(kind === 'choice' ? 'badge choice' : 'badge')
    .text(() => t(KIND_LABEL[kind]));
}

/** Inline allow/deny for a tool approval sitting in the inbox. */
function inboxApprovalActions(store: Store, item: NeedsYouItem) {
  const req = item.session.pending;
  if (!req) return Div().class('inbox-actions');
  const { deviceId, sessionId } = { deviceId: item.deviceId, sessionId: item.session.sessionId };
  return Div()
    .class('inbox-actions')
    .children(
      View('r-button')
        .attr('type', 'warning')
        .text(() => t('action.deny'))
        .on('click', (e) => {
          e.stopPropagation();
          store.decideFor(deviceId, sessionId, req.requestId, false);
        }),
      View('r-button')
        .attr('type', 'primary')
        .text(() => t('action.allow'))
        .on('click', (e) => {
          e.stopPropagation();
          store.decideFor(deviceId, sessionId, req.requestId, true);
        }),
    );
}

/** Inline options for a choice card sitting in the inbox. */
function inboxChoiceActions(store: Store, item: NeedsYouItem) {
  const req = item.session.pendingChoice;
  if (!req) return Div().class('inbox-actions');
  const { deviceId, sessionId } = { deviceId: item.deviceId, sessionId: item.session.sessionId };
  return Div()
    .class('inbox-actions choice')
    .children(
      ...req.options.map((opt) => {
        const recommended = isRecommendedOption(opt, req.recommendation);
        return View('r-button')
          .attr('type', 'primary')
          .class(recommended ? 'choice-opt recommended' : 'choice-opt')
          .text(() => (recommended ? `${opt} · ${t('choice.recommendedShort')}` : opt))
          .on('click', (e) => {
            e.stopPropagation();
            store.answerChoiceFor(deviceId, sessionId, req.choiceId, opt);
          });
      }),
      View('r-button')
        .attr('type', 'warning')
        .text(() => t('choice.ignore'))
        .on('click', (e) => {
          e.stopPropagation();
          store.ignoreChoiceFor(deviceId, sessionId, req.choiceId);
        }),
    );
}

function inboxRow(store: Store, item: NeedsYouItem) {
  const s = item.session;
  const detail =
    item.kind === 'choice'
      ? (s.pendingChoice?.question ?? s.title)
      : item.kind === 'approval'
        ? (s.pending?.summary ?? s.title)
        : s.title;
  return Div()
    .class('inbox-item')
    .children(
      View('button')
        .class('sess inbox-row')
        .on('click', () => openFromSummary(store, s))
        .children(
          Div().class('dot waiting'),
          Div()
            .class('t')
            .children(
              Div()
                .class('title')
                .text(() => detail || t('session.untitled')),
              Div()
                .class('sub')
                .text(
                  () =>
                    `${item.deviceName} · ${truncate(s.cwd, { length: 28, position: 'start' })} · ${formatRelative(
                      s.updatedAt,
                      { style: 'compact' },
                    )}`,
                ),
            ),
          kindBadge(item.kind),
        ),
      item.kind === 'approval'
        ? inboxApprovalActions(store, item)
        : item.kind === 'choice'
          ? inboxChoiceActions(store, item)
          : Div(),
    );
}

function needsYouStrip(store: Store) {
  return Div()
    .class(() => (needsYouInbox(store.devices()).length ? 'inbox show' : 'inbox'))
    .children(
      Div()
        .class('inbox-hd')
        .children(
          Div()
            .class('inbox-title')
            .text(() => t('board.inboxTitle')),
          Div()
            .class('inbox-count')
            .text(() => {
              const n = needsYouInbox(store.devices()).length;
              return n ? t('board.inboxCount', { n: String(n) }) : '';
            }),
        ),
      For<NeedsYouItem>({
        each: () => needsYouInbox(store.devices()),
        key: (item) => item.session.sessionId,
        render: (item) => inboxRow(store, item),
      }),
    );
}

function sessionRow(store: Store, s: SessionSummary) {
  // A button, not a clickable div: the row is the primary way into a session,
  // so it has to be reachable by keyboard and announced as an action.
  return View('button')
    .class('sess')
    .on('click', () => openFromSummary(store, s))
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
      ...(s.status === 'waiting' ? [kindBadge(needsYouKind(s))] : []),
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
      needsYouStrip(store),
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
