import { expect, test } from 'nsh/test';
import { setLocale, t, toggleLocale } from './i18n';

test('i18n defaults to English and switches cleanly to Simplified Chinese', () => {
  setLocale('en');
  expect(t('needsYou')).toBe('Needs you');
  expect(t('connect')).toBe('Connect');

  expect(toggleLocale()).toBe('zh');
  expect(t('needsYou')).toBe('需要你');
  expect(t('connect')).toBe('连接');

  setLocale('en');
});
