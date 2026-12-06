import { describe, expect, test } from 'nsh/test';
import { authHeaders, defaultRelayOrigin } from './relay-api';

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
});
