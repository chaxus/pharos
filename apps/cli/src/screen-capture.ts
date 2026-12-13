/**
 * On-demand remote display screenshot (`screen.capture` over `dev.req/dev.res`).
 *
 * Uses OS-native tools (`screencapture` + `sips` on macOS; `grim` / `scrot` on Linux),
 * compresses to JPEG under the WebSocket frame cap, and immediately unlinks the temp file.
 * Pixels travel directly to the asking client and are never persisted in the relay DO.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MAX_PAYLOAD_BYTES = 550_000;

export type CaptureExec = (cmd: string, args: string[]) => void;

const defaultCaptureExec: CaptureExec = (cmd, args) => {
  execFileSync(cmd, args, { timeout: 10_000, stdio: ['ignore', 'ignore', 'pipe'] });
};

export function captureDisplayJpeg(opts?: {
  maxWidth?: number;
  platform?: NodeJS.Platform;
  exec?: CaptureExec;
  readFile?: (p: string) => Buffer;
  unlink?: (p: string) => void;
}): { mime: string; dataB64: string; bytes: number } {
  const maxWidth = Math.max(480, Math.min(1920, Math.floor(opts?.maxWidth ?? 1280)));
  const platform = opts?.platform ?? process.platform;
  const exec = opts?.exec ?? defaultCaptureExec;
  const readFile = opts?.readFile ?? ((p: string) => readFileSync(p));
  const unlink = opts?.unlink ?? ((p: string) => rmSync(p, { force: true }));
  const tmpPath = join(tmpdir(), `pharos-cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`);

  try {
    if (platform === 'darwin') {
      try {
        exec('screencapture', ['-x', '-t', 'jpg', tmpPath]);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(
          `macOS screencapture failed (${msg.split('\n')[0]}). Grant Screen Recording permission to your terminal/node in System Settings → Privacy & Security.`,
          { cause: e },
        );
      }
      try {
        exec('sips', ['-Z', String(maxWidth), '-s', 'format', 'jpeg', '-s', 'formatOptions', '72', tmpPath]);
      } catch {
        // Keep original capture if sips resize fails
      }
    } else if (platform === 'linux') {
      let captured = false;
      for (const [cmd, args] of [
        ['grim', ['-t', 'jpeg', '-q', '75', tmpPath]],
        ['scrot', ['-q', '75', tmpPath]],
      ] as const) {
        try {
          exec(cmd, [...args]);
          captured = true;
          break;
        } catch {
          /* try next backend */
        }
      }
      if (!captured) {
        throw new Error('No Linux screenshot tool found (install `grim` for Wayland or `scrot` for X11)');
      }
    } else {
      throw new Error(`Remote screen capture is not supported on ${platform}`);
    }

    const buf = readFile(tmpPath);
    if (buf.length === 0) throw new Error('Captured screenshot was empty');
    if (buf.length > MAX_PAYLOAD_BYTES) {
      throw new Error(`Screenshot too large (${Math.round(buf.length / 1024)} KB); retry with smaller maxWidth`);
    }
    return { mime: 'image/jpeg', dataB64: buf.toString('base64'), bytes: buf.length };
  } finally {
    try {
      unlink(tmpPath);
    } catch {
      /* ignore cleanup errors */
    }
  }
}
