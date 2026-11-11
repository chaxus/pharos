/**
 * Session layer: message feed, status bar, slash completion and the composer.
 *
 * The layer is toggled with `display` rather than mounted/unmounted, because
 * voice input and textarea auto-grow are wired imperatively after mount and
 * `Show` would throw those elements away.
 */
import { Div, View, For, Show } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import { truncate } from '../lib/format.ts';
import { WORKING_KEY } from '../lib/status.ts';
import { feedVisibleIn, isRecommendedOption } from '../session-derive.ts';
import { feedItem } from './feed.ts';
import { backButton, layerDisplay } from './common.ts';
import type { Store, FeedItem } from '../store.ts';
import type { SlashCommand } from '../lib/commands.ts';
import type { PlanEntry } from '@alixex/agents-protocol';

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

/**
 * The approval, standing where the composer normally is.
 *
 * This is the one screen decision that matters on a phone: an approval card in the message
 * flow scrolls away while the agent keeps talking, and the reader is left hunting upward for
 * a question that is blocking everything. The composer never moves, so putting the question
 * there means the answer is always exactly one thumb-reach from where you already are.
 */
function approvalPanel(store: Store) {
  const pending = store.pendingApproval;
  return Div()
    .class(() => (pending() ? 'approval show' : 'approval'))
    .children(
      Div()
        .class('approval-head')
        .text(() => {
          const req = pending();
          return req ? t('approval.headline', { tool: req.tool }) : '';
        }),
      // The command in full, wrapped rather than truncated: approving something on the
      // strength of its first forty characters is not approving it.
      View('pre')
        .class('approval-cmd')
        .text(() => pending()?.summary ?? ''),
      Div()
        .class('approval-btns')
        .children(
          View('r-button')
            .attr('type', 'warning')
            .text(() => t('action.deny'))
            .on('click', () => {
              const req = pending();
              if (req) store.decide(req.requestId, false);
            }),
          View('r-button')
            .attr('type', 'primary')
            .text(() => t('action.allow'))
            .on('click', () => {
              const req = pending();
              if (req) store.decide(req.requestId, true);
            }),
        ),
    );
}

/**
 * A fleet / gate choice card: options + recommendation, same composer slot as approvals.
 *
 * Letter/number prefixes in each option (`A: …`) are what the device scores; the whole
 * option string is what we send back so free-text nuance survives.
 */
function choicePanel(store: Store) {
  const pending = store.pendingChoice;
  return Div()
    .class(() => (pending() && !store.pendingApproval() ? 'approval choice show' : 'approval choice'))
    .children(
      Div()
        .class('approval-head')
        .text(() => pending()?.question ?? ''),
      View('pre')
        .class('approval-cmd')
        .text(() => pending()?.summary ?? ''),
      Div()
        .class('choice-options')
        .children(
          For({
            each: () => pending()?.options ?? [],
            key: (opt: string) => opt,
            render: (opt: string) => {
              const recommended = () => isRecommendedOption(opt, pending()?.recommendation);
              return Div()
                .class(() => (recommended() ? 'choice-opt-wrap recommended' : 'choice-opt-wrap'))
                .children(
                  Show({
                    when: recommended,
                    children: () =>
                      Div()
                        .class('rec-note')
                        .text(() => t('choice.recommendedShort')),
                  }),
                  View('r-button')
                    .attr('type', 'primary')
                    .class('choice-opt')
                    .text(() => opt)
                    .on('click', () => {
                      const req = pending();
                      if (req) store.answerChoice(req.choiceId, opt);
                    }),
                );
            },
          }),
        ),
      Div()
        .class('approval-btns')
        .children(
          View('r-button')
            .attr('type', 'warning')
            .text(() => t('choice.ignore'))
            .on('click', () => {
              const req = pending();
              if (req) store.ignoreChoice(req.choiceId);
            }),
        ),
      Div()
        .class('ignore-hint')
        .text(() => t('choice.ignoreHint')),
      Div()
        .class('choice-type-hint')
        .text(() => t('choice.typeHint')),
    );
}

/** The agent's own todo list, collapsed to its counts until opened. */
function planStrip(store: Store) {
  const counts = (): string => {
    const entries = store.plan();
    const parts: string[] = [];
    const done = entries.filter((e) => e.status === 'completed').length;
    const running = entries.filter((e) => e.status === 'in_progress').length;
    const todo = entries.filter((e) => e.status === 'pending').length;
    if (done) parts.push(t('plan.completed', { n: String(done) }));
    if (running) parts.push(t('plan.inProgress', { n: String(running) }));
    if (todo) parts.push(t('plan.pending', { n: String(todo) }));
    return parts.join(' · ');
  };
  return View('details')
    .class(() => (store.plan().length ? 'dock plan show' : 'dock plan'))
    .children(
      View('summary').children(
        View('span')
          .class('dock-title')
          .text(() => t('plan.title')),
        View('span').class('dock-counts').text(counts),
      ),
      Div()
        .class('plan-list')
        .children(
          For<PlanEntry>({
            each: () => store.plan(),
            key: (e) => e.title,
            render: (e) =>
              Div()
                .class(`plan-row ${e.status}`)
                .children(
                  View('span').class('plan-mark').text(PLAN_MARK[e.status]),
                  View('span').class('plan-text').text(e.title),
                ),
          }),
        ),
    );
}

/** Messages waiting behind the running turn. */
function queueDock(store: Store) {
  return Div()
    .class(() => (store.queued().length ? 'dock queue show' : 'dock queue'))
    .children(
      View('span')
        .class('dock-title')
        .text(() => t('queue.title', { n: String(store.queued().length) })),
      View('span')
        .class('dock-preview')
        .text(() => store.queued()[0] ?? ''),
    );
}

/**
 * Token totals for the open session, sitting with the composer.
 *
 * Hidden entirely when the harness does not report usage: an empty strip reads as zero spend,
 * which is a wrong number rather than a missing one.
 */
function statsDock(store: Store) {
  const visible = (): boolean => {
    const harness = store.sessHarness();
    return (harness ? harness.capabilities.usage : true) && store.stats().models.length > 0;
  };
  return Div()
    .class(() => (visible() ? 'dock stats show' : 'dock stats'))
    .text(() => {
      const s = store.stats();
      const hit = s.cacheHit === null ? '' : ` · ${t('stats.cacheHit', { pct: String(Math.round(s.cacheHit * 100)) })}`;
      return `↑${s.input.toLocaleString()} ↓${s.output.toLocaleString()} ⟳${s.cacheRead.toLocaleString()}${hit}`;
    });
}

const PLAN_MARK: Record<PlanEntry['status'], string> = {
  completed: '✓',
  in_progress: '▸',
  pending: '·',
};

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
          // Only while something is actually in flight. It used to render always, so a
          // finished or failed session still offered a Stop that could not do anything and
          // said nothing when it didn't. `Show` is safe here — nothing wires this button
          // imperatively after mount, unlike the composer.
          Show({
            when: () => working() !== null,
            children: () =>
              View('r-button')
                .attr('type', 'warning')
                .text(() => t('action.stop'))
                .on('click', () => store.stopSession()),
          }),
        ),
      Div()
        .class('feed-toolbar')
        .children(
          View('button')
            .class('feed-mode')
            .attr('type', 'button')
            .text(() => (store.feedQuiet() ? t('feed.modeQuiet') : t('feed.modeFull')))
            .on('click', () => store.setFeedQuiet(!store.feedQuiet())),
        ),
      Div()
        .class('feed')
        .ref(refs.feed)
        .children(
          Show({
            when: () => feed().length === 0 && !working(),
            children: () =>
              Div()
                .class('feed-empty')
                .text(() => t('feed.empty')),
          }),
          For<FeedItem>({
            each: () => feedVisibleIn(feed(), store.feedQuiet()),
            key: (i) => i.k,
            render: (i) => feedItem(store, i),
          }),
        ),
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
          statsDock(store),
          planStrip(store),
          queueDock(store),
          approvalPanel(store),
          choicePanel(store),
          Div()
            .class(() => (store.pendingApproval() || store.pendingChoice() ? 'slash-bar hidden' : 'slash-bar'))
            .children(
              ...SLASH_CHIPS.map((c) =>
                View('button')
                  .class('chip')
                  .text(c)
                  .on('click', () => store.sendSlash(c)),
              ),
            ),
          Div()
            .class(() => (store.pendingApproval() || store.pendingChoice() ? 'composer hidden' : 'composer'))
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
