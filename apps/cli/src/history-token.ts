/**
 * Magpie-style history consent: an opaque token the device stores, and that
 * log.index / log.read / usage.stats requests must present.
 *
 * Fleet list/read/write stay ungated — different sensitivity.
 */
import { timingSafeEqual, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CONFIG_DIR } from './cli.ts';

export const HISTORY_TOKEN_PATH = join(CONFIG_DIR, 'history-token');

export const HISTORY_NOT_CONFIGURED = 'history token not configured — run `agents history-grant` on this device';
export const HISTORY_ACCESS_DENIED = 'history access not granted';

/** Mint a new opaque token (hex). */
export function mintHistoryToken(): string {
  return randomBytes(32).toString('hex');
}

export function readHistoryToken(path = HISTORY_TOKEN_PATH): string | null {
  try {
    const raw = readFileSync(path, 'utf8').trim();
    return raw || null;
  } catch {
    return null;
  }
}

export function writeHistoryToken(token: string, path = HISTORY_TOKEN_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
}

/**
 * Constant-time compare. Returns false when either side is missing or lengths differ
 * (still runs a dummy compare so the length check is not a pure early-exit oracle).
 */
export function tokensMatch(expected: string, provided: string | undefined): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided ?? '', 'utf8');
  if (a.length !== b.length) {
    timingSafeEqual(a, Buffer.alloc(a.length));
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * Gate a history-sensitive device query. Throws with a clear message the browser
 * can surface (and, for the "not granted" case, prompt for a token).
 */
export function assertHistoryAccess(requestToken: string | undefined, path = HISTORY_TOKEN_PATH): void {
  const stored = readHistoryToken(path);
  if (!stored) throw new Error(HISTORY_NOT_CONFIGURED);
  if (!tokensMatch(stored, requestToken)) throw new Error(HISTORY_ACCESS_DENIED);
}
