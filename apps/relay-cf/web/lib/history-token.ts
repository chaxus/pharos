/**
 * Browser-side history consent token (magpie-style).
 *
 * Minted on the device via `agents history-grant`, stored here so log / usage
 * device-queries can present it. Fleet queries stay ungated.
 */
import { localStorageGetItem, localStorageSetItem } from 'ranuts/utils';

const STORAGE_KEY = 'agents.historyToken';

export function getHistoryToken(): string | null {
  const raw = localStorageGetItem(STORAGE_KEY);
  const trimmed = raw?.trim();
  return trimmed || null;
}

export function setHistoryToken(token: string): void {
  localStorageSetItem(STORAGE_KEY, token.trim());
}

/** True when the device error is asking for (or rejecting) the history token. */
export function isHistoryAccessError(message: string): boolean {
  return /history access|history token/i.test(message);
}

/**
 * Prompt once for a token when the device rejected history access.
 * Returns the new token, or null if the user cancelled / entered nothing.
 */
export function promptHistoryToken(): string | null {
  const entered = window.prompt(
    'This device requires a history token for Logs and token stats.\n' +
      'Paste the token from `agents history-grant` on that machine:',
  );
  const trimmed = entered?.trim();
  if (!trimmed) return null;
  setHistoryToken(trimmed);
  return trimmed;
}
