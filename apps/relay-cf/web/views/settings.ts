/**
 * Settings layer: notify prefs (interruption budget) and autonomy explainer.
 * Prefs live in localStorage until Web Push lands on the Worker.
 */
import { Div, View, For } from 'ranui/builder';
import { t, type MsgKey } from '../lib/i18n.ts';
import {
  NOTIFY_KINDS,
  QUIET_PRESETS,
  type NotifyKind,
  type NotifyPrefs,
  type QuietHours,
} from '../lib/notify-prefs.ts';
import { backButton, layerDisplay } from './common.ts';
import type { Store } from '../store.ts';

const KIND_LABEL: Record<NotifyKind, MsgKey> = {
  decision: 'settings.kindDecision',
  approval: 'settings.kindApproval',
  result: 'settings.kindResult',
};

const AUTONOMY_ROWS: ReadonlyArray<{ level: string; title: MsgKey; detail: MsgKey }> = [
  { level: 'onboarding', title: 'settings.autoOnboarding', detail: 'settings.autoOnboardingDetail' },
  { level: 'assisted', title: 'settings.autoAssisted', detail: 'settings.autoAssistedDetail' },
  { level: 'autonomous', title: 'settings.autoAutonomous', detail: 'settings.autoAutonomousDetail' },
];

function quietId(range: QuietHours): string {
  if (!range) return 'off';
  const hit = QUIET_PRESETS.find((p) => p.range && p.range.start === range.start && p.range.end === range.end);
  return hit?.id ?? 'off';
}

function patchPrefs(store: Store, patch: Partial<NotifyPrefs>): void {
  const cur = store.notifyPrefs();
  store.setNotifyPrefs({
    ...cur,
    ...patch,
    kinds: patch.kinds ? { ...cur.kinds, ...patch.kinds } : cur.kinds,
  });
}

export function settingsView(store: Store) {
  return Div()
    .class('layer')
    .style(
      'display',
      layerDisplay(() => store.settingsOpen()),
    )
    .children(
      Div()
        .class('bar')
        .children(
          backButton(() => store.setSettingsOpen(false)),
          Div()
            .class('info')
            .children(
              Div()
                .class('title')
                .text(() => t('settings.title')),
              Div()
                .class('sub')
                .text(() => t('settings.sub')),
            ),
        ),
      Div()
        .class('form settings-form')
        .children(
          Div()
            .class('settings-section')
            .children(
              Div()
                .class('settings-hd')
                .text(() => t('settings.notifyTitle')),
              Div()
                .class('hint')
                .text(() => t('settings.notifyHint')),
              For({
                each: () => [...NOTIFY_KINDS],
                key: (k: NotifyKind) => k,
                render: (kind: NotifyKind) =>
                  View('button')
                    .class('field-check')
                    .attr('type', 'button')
                    .text(() => `${store.notifyPrefs().kinds[kind] ? '[x]' : '[ ]'} ${t(KIND_LABEL[kind])}`)
                    .on('click', () => {
                      const on = !store.notifyPrefs().kinds[kind];
                      patchPrefs(store, { kinds: { ...store.notifyPrefs().kinds, [kind]: on } });
                    }),
              }),
              Div()
                .class('field-label')
                .text(() => t('settings.quietTitle')),
              For({
                each: () => [...QUIET_PRESETS],
                key: (p: (typeof QUIET_PRESETS)[number]) => p.id,
                render: (p: (typeof QUIET_PRESETS)[number]) =>
                  View('button')
                    .class(() =>
                      quietId(store.notifyPrefs().quietHours) === p.id ? 'field-check active' : 'field-check',
                    )
                    .attr('type', 'button')
                    .text(() => t(p.labelKey as MsgKey))
                    .on('click', () => patchPrefs(store, { quietHours: p.range })),
              }),
              View('r-button')
                .attr('type', 'primary')
                .text(() => t('settings.enableBrowserNotify'))
                .on('click', () => void store.requestNotifyPermission()),
            ),
          Div()
            .class('settings-section')
            .children(
              Div()
                .class('settings-hd')
                .text(() => t('settings.feedTitle')),
              View('button')
                .class('field-check')
                .attr('type', 'button')
                .text(() => `${store.feedQuiet() ? '[x]' : '[ ]'} ${t('settings.feedQuiet')}`)
                .on('click', () => store.setFeedQuiet(!store.feedQuiet())),
              Div()
                .class('hint')
                .text(() => t('settings.feedQuietHint')),
            ),
          Div()
            .class('settings-section')
            .children(
              Div()
                .class('settings-hd')
                .text(() => t('settings.autoTitle')),
              Div()
                .class('hint')
                .text(() => t('settings.autoHint')),
              ...AUTONOMY_ROWS.map((row) =>
                Div()
                  .class('auto-row')
                  .children(
                    Div()
                      .class('auto-title')
                      .text(() => t(row.title)),
                    Div()
                      .class('hint')
                      .text(() => t(row.detail)),
                  ),
              ),
            ),
        ),
    );
}
