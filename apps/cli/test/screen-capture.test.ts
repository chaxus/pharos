import { describe, it, expect } from 'vitest';
import { captureDisplayJpeg } from '../src/screen-capture.ts';

describe('on-demand remote screen capture', () => {
  it('invokes screencapture + sips on macOS and cleans up temp file', () => {
    const calls: { cmd: string; args: string[] }[] = [];
    let unlinked = '';
    const res = captureDisplayJpeg({
      maxWidth: 1200,
      platform: 'darwin',
      exec: (cmd, args) => calls.push({ cmd, args }),
      readFile: () => Buffer.from('fake-jpeg-bytes'),
      unlink: (p) => {
        unlinked = p;
      },
    });
    expect(calls[0]?.cmd).toBe('screencapture');
    expect(calls[1]?.cmd).toBe('sips');
    expect(res.mime).toBe('image/jpeg');
    expect(res.bytes).toBe(15);
    expect(unlinked).toContain('pharos-cap-');
  });

  it('falls back from grim to scrot on Linux and surfaces a clear error if neither exists', () => {
    const calls: string[] = [];
    const res = captureDisplayJpeg({
      platform: 'linux',
      exec: (cmd) => {
        calls.push(cmd);
        if (cmd === 'grim') throw new Error('ENOENT');
      },
      readFile: () => Buffer.from('scrot-jpg'),
      unlink: () => {},
    });
    expect(calls).toEqual(['grim', 'scrot']);
    expect(res.bytes).toBe(9);

    expect(() =>
      captureDisplayJpeg({
        platform: 'linux',
        exec: () => {
          throw new Error('ENOENT');
        },
        readFile: () => Buffer.alloc(0),
        unlink: () => {},
      }),
    ).toThrow(/No Linux screenshot tool found/);
  });
});
