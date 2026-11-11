/**
 * Home board — noop-shaped: Needs you first, one-tap new goal, machines secondary.
 */
import { Div, View, For, Show } from 'ranui/builder';
import { t, type MsgKey } from '../lib/i18n.ts';
import { formatRelative, truncate } from '../lib/format.ts';
import { dayPart } from '../lib/greeting.ts';
import { statusText } from '../lib/status.ts';
import {
  isRecommendedOption,
  needsYouInbox,
  needsYouKind,
  primaryDevice,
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

const GREET_KEY: Record<ReturnType<typeof dayPart>, MsgKey> = {
  late: 'board.greetLate',
  morning: 'board.greetMorning',
  afternoon: 'board.greetAfternoon',
  evening: 'board.greetEvening',
};

function kindBadge(kind: NeedsYouKind) {
  return Div()
    .class(kind === 'choice' ? 'badge choice' : 'badge')
    .text(() => t(KIND_LABEL[kind]));
}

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

function inboxChoiceActions(store: Store, item: NeedsYouItem) {
  const req = item.session.pendingChoice;
  if (!req) return Div().class('inbox-actions');
  const { deviceId, sessionId } = { deviceId: item.deviceId, sessionId: item.session.sessionId };
  return Div()
    .class('inbox-actions choice')
    .children(
      ...req.options.map((opt) => {
        const recommended = isRecommendedOption(opt, req.recommendation);
        return Div()
          .class(recommended ? 'choice-opt-wrap recommended' : 'choice-opt-wrap')
          .children(
            ...(recommended
              ? [
                  Div()
                    .class('rec-note')
                    .text(() => t('choice.recommendedShort')),
                ]
              : []),
            View('r-button')
              .attr('type', 'primary')
              .class('choice-opt')
              .text(() => opt)
              .on('click', (e) => {
                e.stopPropagation();
                store.answerChoiceFor(deviceId, sessionId, req.choiceId, opt);
              }),
          );
      }),
      View('r-button')
        .attr('type', 'warning')
        .text(() => t('choice.ignore'))
        .on('click', (e) => {
          e.stopPropagation();
          store.ignoreChoiceFor(deviceId, sessionId, req.choiceId);
        }),
      Div()
        .class('ignore-hint')
        .text(() => t('choice.ignoreHint')),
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

function homeHero(store: Store) {
  return Div()
    .class('home-hero')
    .children(
      Div()
        .class('home-greet')
        .text(() => t(GREET_KEY[dayPart()])),
      Div()
        .class('home-contract')
        .text(() => t('board.contract')),
      View('r-button')
        .attr('type', 'primary')
        .class('home-cta')
        .text(() => t('action.newTask'))
        .on('click', () => {
          const d = primaryDevice(store.devices());
          if (d) store.openTask(d);
        }),
      Show({
        when: () => store.devices().length > 1,
        children: () =>
          Div()
            .class('hint')
            .text(() => {
              const d = primaryDevice(store.devices());
              return d ? t('board.goalOn', { name: d.name }) : '';
            }),
      }),
    );
}

function sessionRow(store: Store, s: SessionSummary) {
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
      Show({
        when: () => store.devices().length > 0,
        children: () => homeHero(store),
      }),
      needsYouStrip(store),
      View('details')
        .class('channels')
        .children(
          View('summary')
            .class('machines-hd')
            .text(() => t('board.channels')),
          Div()
            .class('hint')
            .text(() => t('board.channelsHint')),
          View('r-button')
            .text(() => t('board.channelsOpen'))
            .on('click', () => {
              const d = primaryDevice(store.devices());
              store.fleet.bindDevice(d);
              store.fleet.setDir('channels');
              void store.fleet.list('channels');
              store.setSettingsOpen(true);
            }),
          For({
            each: () => (store.fleet.dir() === 'channels' ? store.fleet.entries() : []),
            key: (e: { path: string }) => e.path,
            render: (e: { path: string }) =>
              View('button')
                .class('sess')
                .text(() => e.path.replace(/^channels\//, '').replace(/\.md$/, ''))
                .on('click', () => {
                  store.setSettingsOpen(true);
                  void store.fleet.openFile(e.path);
                }),
          }),
        ),
      View('details')
        .class('machines')
        .attr('open', '')
        .children(
          View('summary')
            .class('machines-hd')
            .text(() => t('board.machines')),
          For<DeviceSummary>({
            each: () => store.devices(),
            key: (d) => d.id,
            render: (d) => deviceCard(store, d),
          }),
        ),
      Show({
        when: () => store.devices().length === 0,
        children: () =>
          Div()
            .class('empty big')
            .children(
              Div()
                .class('home-greet')
                .text(() => t(GREET_KEY[dayPart()])),
              Div()
                .class('home-contract')
                .text(() => t('board.noDevice')),
            ),
      }),
    );
}
