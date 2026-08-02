/**
 * Logs and token usage for one device.
 *
 * Both tabs read the agent's own transcripts on that machine, which is why the numbers
 * cover sessions tether never started — anything run from the terminal or the editor
 * counts too. That is the question worth answering on a phone: what is this machine
 * spending, not what did I dispatch.
 */
import { Div, View, For, Show } from 'ranui/builder';
import { formatRelative, truncate } from '../lib/format.ts';
import { t } from '../lib/i18n.ts';
import { backButton, layerDisplay } from './common.ts';
import { USAGE_WINDOWS } from '../logs-store.ts';
import type { Store } from '../store.ts';
import type { TranscriptEntry, UsageRow } from '@alixex/tether-protocol';

/** Thousands separators make a seven-digit token count readable at a glance. */
const num = (n: number): string => n.toLocaleString();

/** Compact byte size for the transcript list. */
const bytes = (n: number): string => {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
};

function usageTotals(rows: UsageRow[]): { input: number; output: number; cacheRead: number; sessions: number } {
  return rows.reduce(
    (acc, r) => ({
      input: acc.input + r.inputTokens,
      output: acc.output + r.outputTokens,
      cacheRead: acc.cacheRead + r.cacheReadTokens,
      sessions: acc.sessions + r.sessions,
    }),
    { input: 0, output: 0, cacheRead: 0, sessions: 0 },
  );
}

function usageTab(store: Store) {
  const { logs } = store;
  return Div()
    .class('usage')
    .style('display', () => (logs.tab() === 'usage' ? '' : 'none'))
    .children(
      // Window picker
      Div()
        .class('chips')
        .children(
          ...USAGE_WINDOWS.map((days) =>
            View('button')
              .class(() => (logs.sinceDays() === days ? 'chip on' : 'chip'))
              .text(() => t('logs.days', { days: String(days) }))
              .on('click', () => logs.setWindow(days)),
          ),
        ),

      Show({
        when: () => logs.usageRows().length > 0,
        children: () =>
          Div()
            .class('totals')
            .children(
              ...(
                [
                  ['logs.totalIn', (v: ReturnType<typeof usageTotals>) => v.input],
                  ['logs.totalOut', (v: ReturnType<typeof usageTotals>) => v.output],
                  ['logs.totalCache', (v: ReturnType<typeof usageTotals>) => v.cacheRead],
                ] as const
              ).map(([key, pick]) =>
                Div()
                  .class('total')
                  .children(
                    Div()
                      .class('n')
                      .text(() => num(pick(usageTotals(logs.usageRows())))),
                    Div()
                      .class('l')
                      .text(() => t(key)),
                  ),
              ),
            ),
      }),

      Show({
        when: () => logs.partial(),
        children: () =>
          Div()
            .class('hint warn')
            .text(() => t('logs.partial')),
      }),

      // One row per day × model
      For<UsageRow>({
        each: () => logs.usageRows(),
        key: (r) => `${r.day}|${r.model}`,
        render: (r) =>
          Div()
            .class('urow')
            .children(
              Div()
                .class('t')
                .children(
                  Div().class('title').text(r.model),
                  Div()
                    .class('sub')
                    .text(() => `${r.day} · ${t('logs.sessionCount', { n: String(r.sessions) })}`),
                ),
              Div()
                .class('nums')
                .children(
                  Div()
                    .class('n')
                    .text(`↑ ${num(r.inputTokens)}`),
                  Div()
                    .class('n')
                    .text(`↓ ${num(r.outputTokens)}`),
                  Div()
                    .class('n dim')
                    .text(`⟳ ${num(r.cacheReadTokens)}`),
                ),
            ),
      }),

      Show({
        when: () => !logs.loading() && logs.usageRows().length === 0,
        children: () =>
          Div()
            .class('empty')
            .text(() => t('logs.noUsage')),
      }),

      Show({
        when: () => logs.usageRows().length > 0,
        children: () =>
          Div()
            .class('form')
            .children(
              View('r-button')
                .text(() => t('logs.exportCsv'))
                .on('click', () => logs.exportUsage()),
              Div()
                .class('hint')
                .text(() => t('logs.tokensOnly')),
            ),
      }),
    );
}

function logRow(store: Store, e: TranscriptEntry) {
  const { logs } = store;
  return Div()
    .class('lrow')
    .children(
      Div()
        .class('t')
        .children(
          Div()
            .class('title')
            .text(() => truncate(e.title, 80)),
          Div()
            .class('sub')
            .text(
              () =>
                `${formatRelative(e.modifiedAt)} · ${bytes(e.bytes)} · ${truncate(e.cwd, { length: 34, position: 'start' })}`,
            ),
        ),
      ...(e.viaTether
        ? [
            Div()
              .class('badge')
              .text(() => t('logs.viaTether')),
          ]
        : []),
      Div()
        .class('acts')
        .children(
          View('r-button')
            .text(() => t('logs.md'))
            .on('click', () => void logs.exportEntry(e, 'markdown')),
          View('r-button')
            .text(() => t('logs.jsonl'))
            .on('click', () => void logs.exportEntry(e, 'jsonl')),
        ),
    );
}

function logsTab(store: Store) {
  const { logs } = store;
  return Div()
    .class('logs')
    .style('display', () => (logs.tab() === 'logs' ? '' : 'none'))
    .children(
      For<TranscriptEntry>({
        each: () => logs.entries(),
        key: (e) => e.id,
        render: (e) => logRow(store, e),
      }),
      Show({
        when: () => !logs.loading() && logs.entries().length === 0,
        children: () =>
          Div()
            .class('empty')
            .text(() => t('logs.noLogs')),
      }),
    );
}

export function logsView(store: Store) {
  const { logs } = store;
  return Div()
    .class('layer')
    .style(
      'display',
      layerDisplay(() => !!logs.logsFor()),
    )
    .children(
      Div()
        .class('bar')
        .children(
          backButton(() => logs.close()),
          Div()
            .class('info')
            .children(
              Div()
                .class('title')
                .text(() => t('logs.title')),
              Div()
                .class('sub')
                .text(() => logs.logsFor()?.name ?? ''),
            ),
        ),

      Div()
        .class('tabs')
        .children(
          View('button')
            .class(() => (logs.tab() === 'usage' ? 'tab on' : 'tab'))
            .text(() => t('logs.tabUsage'))
            .on('click', () => logs.switchTab('usage')),
          View('button')
            .class(() => (logs.tab() === 'logs' ? 'tab on' : 'tab'))
            .text(() => t('logs.tabLogs'))
            .on('click', () => logs.switchTab('logs')),
        ),

      Show({
        when: () => logs.loading(),
        children: () =>
          Div()
            .class('hint')
            .text(() => t('logs.loading')),
      }),
      // Streaming a transcript can take a moment on a large session; show how far along it is.
      Show({
        when: () => logs.exporting() !== null,
        children: () =>
          Div()
            .class('hint')
            .text(() => t('logs.exporting', { pct: String(Math.round((logs.exporting() ?? 0) * 100)) })),
      }),

      usageTab(store),
      logsTab(store),
    );
}
