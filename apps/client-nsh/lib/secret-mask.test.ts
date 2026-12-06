import { expect, test } from 'nsh/test';
import { maskSecrets } from './secret-mask';

test('maskSecrets redacts API keys, Bearer tokens, and .env secrets while leaving normal text alone', () => {
  const plain = maskSecrets('Hello world, ran 18 tests in 0.2s.');
  expect(plain.maskedCount).toBe(0);
  expect(plain.text).toBe('Hello world, ran 18 tests in 0.2s.');

  const sample = [
    'key=sk-ant-api03-1234567890abcdef1234',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    'AGENTS_KEY=supersecretvalue9999',
  ].join('\n');
  const res = maskSecrets(sample);
  expect(res.maskedCount).toBe(3);
  expect(res.text).not.toContain('1234567890abcdef');
  expect(res.text).not.toContain('eyJhbGciOiJIUzI1NiIs');
  expect(res.text).not.toContain('supersecretvalue');
  expect(res.text).toContain('••••');
});
