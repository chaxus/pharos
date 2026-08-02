/** Bits shared by more than one full-screen layer. */
import { View } from 'ranui/builder';
import { t } from '../lib/i18n.ts';

export const backButton = (onClick: () => void) =>
  View('button')
    .class('back')
    .text(() => t('action.back'))
    .on('click', onClick);

/** Layers toggle via `display` so imperatively wired children survive. */
export const layerDisplay = (open: () => boolean) => () => (open() ? 'flex' : 'none');
