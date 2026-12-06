import { describe, expect, test } from 'nsh/test';
import { authHeaders, defaultRelayOrigin, extractMagicLink } from './relay-api';

describe('relay-api helpers', () => {
  test('defaultRelayOrigin uses same-origin on deployed web', () => {
    expect(
      defaultRelayOrigin({ origin: 'https://pharos.example.com/', hostname: 'pharos.example.com', port: '' }),
    ).toBe('https://pharos.example.com');
  });

  test('defaultRelayOrigin falls back to local relay on nsh web dev port or native', () => {
    expect(defaultRelayOrigin({ origin: 'http://127.0.0.1:8790', hostname: '127.0.0.1', port: '8790' })).toBe(
      'http://127.0.0.1:8787',
    );
    expect(defaultRelayOrigin(null)).toBe('http://127.0.0.1:8787');
  });

  test('authHeaders attaches Bearer token only when non-empty', () => {
    expect(authHeaders('')).toEqual({});
    expect(authHeaders('v1.abc.def', { 'content-type': 'application/json' })).toEqual({
      'content-type': 'application/json',
      Authorization: 'Bearer v1.abc.def',
    });
  });

  test('extractMagicLink parses https ?magic= and pharos://magic links', () => {
    expect(extractMagicLink('https://pharos.example.com/?magic=phm_abc123')).toEqual({
      code: 'phm_abc123',
      origin: 'https://pharos.example.com',
    });
    expect(extractMagicLink('pharos://magic?origin=https://pharos.example.com/&code=phm_xyz')).toEqual({
      code: 'phm_xyz',
      origin: 'https://pharos.example.com',
    });
    expect(extractMagicLink('https://pharos.example.com/?magic=not_a_magic')).toBeNull();
  });
});
