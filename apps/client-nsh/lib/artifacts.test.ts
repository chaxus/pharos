import { expect, test } from 'nsh/test';
import { buildArtifactDocument, extractArtifacts } from './artifacts';

test('extractArtifacts parses artifact/html/svg blocks and wraps with pharosSend bridge', () => {
  const md = [
    'Here is a live dashboard:',
    '```artifact Release Checklist',
    '<button onclick="pharosSend(\'Deploy now\')">Deploy</button>',
    '```',
    'And a chart:',
    '```svg',
    '<svg viewBox="0 0 100 40"><rect width="100" height="40"/></svg>',
    '```',
  ].join('\n');

  const arts = extractArtifacts(md, 'blk-1');
  expect(arts.length).toBe(2);
  expect(arts[0]?.title).toBe('Release Checklist');
  expect(arts[0]?.kind).toBe('html');
  expect(arts[1]?.kind).toBe('svg');

  const doc = buildArtifactDocument(arts[0]!);
  expect(doc).toContain('window.pharosSend');
  expect(doc).toContain('Deploy now');
});

test('extractArtifacts ignores tiny inline html snippets under 40 chars', () => {
  expect(extractArtifacts('```html\n<div>hi</div>\n```', 'blk-2')).toEqual([]);
});
