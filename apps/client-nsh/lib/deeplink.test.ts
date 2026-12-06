import { expect, test } from 'nsh/test';
import { parseDeepLink } from './deeplink';

test('parseDeepLink accepts valid pharos:// session and tab links', () => {
  expect(parseDeepLink('pharos://session/mac-1/sess-42')).toEqual({
    kind: 'session',
    deviceId: 'mac-1',
    sessionId: 'sess-42',
  });
  expect(parseDeepLink('pharos://goal')).toEqual({ kind: 'goal' });
  expect(parseDeepLink('pharos://fleet')).toEqual({ kind: 'tab', tab: 'fleet' });
  expect(parseDeepLink('pharos://usage')).toEqual({ kind: 'tab', tab: 'usage' });
  expect(parseDeepLink('pharos://screen')).toEqual({ kind: 'tab', tab: 'screen' });
});

test('parseDeepLink rejects other schemes and unsafe segments', () => {
  expect(parseDeepLink('https://example.com/session/a/b')).toBe(null);
  expect(parseDeepLink('pharos://session/bad%20space/s1')).toBe(null);
  expect(parseDeepLink('pharos://session/only-one')).toBe(null);
  expect(parseDeepLink('pharos://unknown')).toBe(null);
  expect(parseDeepLink('not a url')).toBe(null);
});
