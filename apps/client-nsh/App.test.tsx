import { expect, open, test } from 'nsh/test';

test('shows agents shell chrome', async () => {
  const app = await open('./App.tsx');
  const texts = app.texts();
  expect(texts).toContain('agents');
  expect(texts.some((t) => t.includes('Status:'))).toBe(true);
  expect(texts).toContain('Connect');
  expect(texts).toContain('Stop');
  expect(texts).toContain('Screen');
  expect(texts).toContain('Sessions');
  expect(texts.some((t) => t.includes('Control plane:'))).toBe(true);
});
