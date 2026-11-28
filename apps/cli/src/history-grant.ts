/**
 * `agents history-grant` — mint (or rotate) the history consent token.
 *
 * Prints the token once to stdout. The device stores it under
 * ~/.config/agents/history-token; the console must present the same value on
 * log.index / log.read / usage.stats.
 */
import { HISTORY_TOKEN_PATH, mintHistoryToken, readHistoryToken, writeHistoryToken } from './history-token.ts';
import { EXIT } from './cli.ts';

export function runHistoryGrant(opts: {
  rotate?: boolean;
  tokenPath?: string;
  /** Override stdout for tests. */
  print?: (line: string) => void;
}): number {
  const path = opts.tokenPath ?? HISTORY_TOKEN_PATH;
  const print = opts.print ?? ((line: string) => console.log(line));
  const existing = readHistoryToken(path);
  if (existing && !opts.rotate) {
    print('history token already set (not shown). Pass --rotate to mint a new one and invalidate the old.');
    return EXIT.OK;
  }
  const token = mintHistoryToken();
  writeHistoryToken(token, path);
  print(token);
  if (opts.rotate && existing) {
    print('(rotated — previous token no longer grants history access)');
  } else {
    print('Store this token in the console when Logs asks for it. It will not be shown again.');
  }
  return EXIT.OK;
}
