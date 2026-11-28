/** "New goal" layer: pick an agent first, then directory, describe, dispatch. */
import { Div, View, For, Show } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import { truncate } from '../lib/format.ts';
import { backButton, layerDisplay } from './common.ts';
import type { Store } from '../store.ts';
import type { HarnessSummary } from '@alixex/agents-protocol';

export function taskView(store: Store) {
  const { taskFor, refs, pickedCwd } = store;
  return Div()
    .class('layer')
    .style(
      'display',
      layerDisplay(() => !!taskFor()),
    )
    .children(
      Div()
        .class('bar')
        .children(
          backButton(() => store.setTaskFor(null)),
          Div()
            .class('info')
            .children(
              Div()
                .class('title')
                .text(() => t('task.title')),
              Div()
                .class('sub')
                .text(() => taskFor()?.name ?? ''),
            ),
        ),
      Div()
        .class('form')
        .children(
          // Agent first — no silent default; dispatch is refused without a pick.
          Div().children(
            View('label')
              .class('field-label')
              .text(() => t('task.harnessLabel')),
            View('r-select')
              .attr('trigger', 'click')
              .attr('placeholder', () => t('task.harnessPick'))
              .on('change', (e) => store.setPickedHarness((e as CustomEvent<{ value?: string }>).detail?.value ?? ''))
              .children(
                For<HarnessSummary>({
                  each: () => taskFor()?.harnesses ?? [],
                  key: (h) => h.name,
                  render: (h) =>
                    View('r-option')
                      .attr('value', h.name)
                      .text(truncate(h.label, { length: 34 })),
                }),
              ),
            Div()
              .class('hint')
              .text(() => t('task.harnessHint')),
          ),
          // Zero projects → type a path. One project → locked in (openTask set it). Many → pick.
          Show({
            when: () => (taskFor()?.projects.length ?? 0) === 1,
            children: () =>
              Div().children(
                View('label')
                  .class('field-label')
                  .text(() => t('task.dirLabel')),
                Div()
                  .class('dir-locked')
                  .text(() => truncate(pickedCwd() || taskFor()?.projects[0] || '', { length: 48, position: 'start' })),
              ),
          }),
          Show({
            when: () => (taskFor()?.projects.length ?? 0) > 1,
            children: () =>
              Div().children(
                View('label')
                  .class('field-label')
                  .text(() => t('task.dirLabel')),
                View('r-select')
                  .attr('trigger', 'click')
                  .attr('placeholder', () => t('task.dirPick'))
                  .on('change', (e) => store.setPickedCwd((e as CustomEvent<{ value?: string }>).detail?.value ?? ''))
                  .children(
                    For<string>({
                      each: () => taskFor()?.projects ?? [],
                      key: (p) => p,
                      render: (p) =>
                        View('r-option')
                          .attr('value', p)
                          .text(truncate(p, { length: 34, position: 'start' })),
                    }),
                  ),
                View('input')
                  .ref(refs.taskCwd)
                  .attr('placeholder', () => t('task.dirOther')),
              ),
          }),
          Show({
            when: () => (taskFor()?.projects.length ?? 0) === 0,
            children: () =>
              Div().children(
                View('label')
                  .class('field-label')
                  .text(() => t('task.dirLabel')),
                View('input')
                  .ref(refs.taskCwd)
                  .attr('placeholder', () => t('task.dirPlaceholder')),
              ),
          }),
          // Provider profiles only apply to the built-in Claude host (ACP harnesses own their models).
          Show({
            when: () => store.pickedHarness() === 'claude' && (taskFor()?.profiles.length ?? 0) > 0,
            children: () =>
              Div().children(
                View('label')
                  .class('field-label')
                  .text(() => t('task.profileLabel')),
                View('r-select')
                  .attr('trigger', 'click')
                  .attr('placeholder', () => t('task.profileDefault'))
                  .on('change', (e) => {
                    store.setPickedProfile((e as CustomEvent<{ value?: string }>).detail?.value ?? '');
                    store.setPickedModel('');
                  })
                  .children(
                    View('r-option')
                      .attr('value', '')
                      .text(() => t('task.profileDefault')),
                    For<{ name: string; label: string; models?: string[] }>({
                      each: () => taskFor()?.profiles ?? [],
                      key: (p) => p.name,
                      render: (p) =>
                        View('r-option')
                          .attr('value', p.name)
                          .text(truncate(p.label, { length: 34 })),
                    }),
                  ),
                Show({
                  when: () => {
                    const name = store.pickedProfile();
                    const p = taskFor()?.profiles.find((x) => x.name === name);
                    return (p?.models?.length ?? 0) > 0;
                  },
                  children: () =>
                    Div().children(
                      View('label')
                        .class('field-label')
                        .text(() => t('task.modelLabel')),
                      View('r-select')
                        .attr('trigger', 'click')
                        .attr('placeholder', () => t('task.modelDefault'))
                        .on('change', (e) =>
                          store.setPickedModel((e as CustomEvent<{ value?: string }>).detail?.value ?? ''),
                        )
                        .children(
                          View('r-option')
                            .attr('value', '')
                            .text(() => t('task.modelDefault')),
                          For<string>({
                            each: () => taskFor()?.profiles.find((x) => x.name === store.pickedProfile())?.models ?? [],
                            key: (m) => m,
                            render: (m) =>
                              View('r-option')
                                .attr('value', m)
                                .text(truncate(m, { length: 34 })),
                          }),
                        ),
                    ),
                }),
              ),
          }),
          View('label')
            .class('field-label')
            .text(() => t('task.promptLabel')),
          View('textarea')
            .ref(refs.taskPrompt)
            .attr('placeholder', () => t('task.promptPlaceholder')),
          View('button')
            .class('field-check')
            .attr('type', 'button')
            .text(() => `${store.asGoal() ? '[x]' : '[ ]'} ${t('task.asGoal')}`)
            .on('click', () => store.setAsGoal(!store.asGoal())),
          View('button')
            .ref(refs.taskMic)
            .class('mic')
            .text(() => t('action.voice')),
          View('r-button')
            .attr('type', 'primary')
            .text(() => t('task.submit'))
            .on('click', () => store.submitTask()),
        ),
    );
}
