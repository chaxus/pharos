import { expect, open, test } from 'nsh/test';

test('shows Pharos login shell chrome', async () => {
  const app = await open('./App.tsx');
  const texts = app.texts();
  expect(texts).toContain('Pharos');
  expect(texts).toContain('Sign in to your workspace');
  expect(texts).toContain('Relay URL');
  expect(texts).toContain('Access Key');
  expect(texts).toContain('Continue');
});
