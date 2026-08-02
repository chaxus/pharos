/** "New task" layer: pick a directory, describe the task, dispatch. */
import { Div, View, For, Show } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import { truncate } from '../lib/format.ts';
import { backButton, layerDisplay } from './common.ts';
import type { Store } from '../store.ts';

export function taskView(store: Store) {
  const { taskFor, refs } = store;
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
          View('label')
            .class('field-label')
            .text(() => t('task.dirLabel')),
          // Shown only when the device actually advertised directories. Paths
          // usually contain a username, so nothing is ever pre-filled for you.
          Show({
            when: () => (taskFor()?.projects.length ?? 0) > 0,
            children: () =>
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
          }),
          View('input')
            .ref(refs.taskCwd)
            .attr('placeholder', () => t('task.dirPlaceholder')),
          View('label')
            .class('field-label')
            .text(() => t('task.promptLabel')),
          View('textarea')
            .ref(refs.taskPrompt)
            .attr('placeholder', () => t('task.promptPlaceholder')),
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
