/** "New task" layer: pick a directory when needed, describe the task, dispatch. */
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
          // Only for devices that advertised presets. Picking nothing is the normal
          // case and sends no profile at all, so the machine runs on whatever it is
          // already set up to use — for most people, their Claude subscription.
          Show({
            when: () => (taskFor()?.profiles.length ?? 0) > 0,
            children: () =>
              Div().children(
                View('label')
                  .class('field-label')
                  .text(() => t('task.profileLabel')),
                View('r-select')
                  .attr('trigger', 'click')
                  .attr('placeholder', () => t('task.profileDefault'))
                  .on('change', (e) =>
                    store.setPickedProfile((e as CustomEvent<{ value?: string }>).detail?.value ?? ''),
                  )
                  .children(
                    View('r-option')
                      .attr('value', '')
                      .text(() => t('task.profileDefault')),
                    For<{ name: string; label: string }>({
                      each: () => taskFor()?.profiles ?? [],
                      key: (p) => p.name,
                      render: (p) =>
                        View('r-option')
                          .attr('value', p.name)
                          .text(truncate(p.label, { length: 34 })),
                    }),
                  ),
              ),
          }),
          // Shown only when the device offers more than its built-in host. One harness is
          // the normal case, and a picker with a single entry is a decision nobody has.
          Show({
            when: () => (taskFor()?.harnesses?.length ?? 0) > 1,
            children: () =>
              Div().children(
                View('label')
                  .class('field-label')
                  .text(() => t('task.harnessLabel')),
                View('r-select')
                  .attr('trigger', 'click')
                  .attr('placeholder', () => t('task.harnessDefault'))
                  .on('change', (e) =>
                    store.setPickedHarness((e as CustomEvent<{ value?: string }>).detail?.value ?? ''),
                  )
                  .children(
                    For<HarnessSummary>({
                      each: () => taskFor()?.harnesses ?? [],
                      key: (h) => h.name,
                      render: (h) =>
                        View('r-option')
                          .attr('value', h.name === 'claude' ? '' : h.name)
                          .text(truncate(h.label, { length: 34 })),
                    }),
                  ),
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
