/** Preview layer: proxy a dev server running on the device to this browser. */
import { Div, View } from 'ranui/builder';
import { t } from '../lib/i18n.ts';
import { backButton, layerDisplay } from './common.ts';
import type { Store } from '../store.ts';

export function previewView(store: Store) {
  const { previewFor, refs } = store;
  return Div()
    .class('layer')
    .style(
      'display',
      layerDisplay(() => !!previewFor()),
    )
    .children(
      Div()
        .class('bar')
        .children(
          backButton(() => store.setPreviewFor(null)),
          Div()
            .class('info')
            .children(
              Div()
                .class('title')
                .text(() => t('preview.title')),
              Div()
                .class('sub')
                .text(() => previewFor()?.name ?? ''),
            ),
        ),
      Div()
        .class('form')
        .children(
          View('label')
            .class('field-label')
            .text(() => t('preview.portLabel')),
          View('input').ref(refs.previewPort).attr('inputmode', 'numeric').attr('placeholder', '5173'),
          View('r-button')
            .attr('type', 'primary')
            .text(() => t('preview.open'))
            .on('click', () => store.submitPreview()),
          Div()
            .class('hint')
            .text(() => t('preview.hint')),
        ),
    );
}
