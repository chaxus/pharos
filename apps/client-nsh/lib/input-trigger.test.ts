import { expect, test } from 'nsh/test';
import { applyTriggerSuggestion, detectInputTrigger, getTriggerSuggestions } from './input-trigger';

test('detectInputTrigger matches leading slash commands and inline @file mentions', () => {
  const slash = detectInputTrigger('/us');
  expect(slash).toEqual({ kind: 'slash', query: 'us', replaceStart: 0 });
  const slashItems = getTriggerSuggestions(slash, []);
  expect(slashItems.map((i) => i.label)).toEqual(['/usage']);

  const mention = detectInputTrigger('please check @read');
  expect(mention).toEqual({ kind: 'file', query: 'read', replaceStart: 13 });
  const fileItems = getTriggerSuggestions(mention, ['README.md', 'package.json']);
  expect(fileItems.map((i) => i.label)).toEqual(['@README.md']);
  expect(applyTriggerSuggestion('please check @read', mention!, fileItems[0]!.insertText)).toBe(
    'please check @README.md ',
  );
});
