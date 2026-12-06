import { expect, open, test } from 'nsh/test';

test('shows Pharos login shell chrome', async () => {
  const app = await open('./App.tsx');
  const texts = app.texts();
  expect(texts).toContain('Pharos');
  expect(texts.some((t) => t.includes('Autonomous fleet console'))).toBe(true);
  expect(texts).toContain('Connect to your Pharos relay');
  expect(texts).toContain('Relay URL');
  expect(texts).toContain('Access Key');
  expect(texts).toContain('Connect');
});
