/** Session status / working-mode labels. Text lives in i18n; these map to keys. */
import { t, type MsgKey } from './i18n.ts';

const STATUS_KEY: Record<string, MsgKey> = {
  running: 'status.running',
  waiting: 'status.waiting',
  done: 'status.done',
  error: 'status.error',
  interrupted: 'status.interrupted',
};

export const WORKING_KEY = {
  sent: 'working.sent',
  run: 'working.run',
  perm: 'working.perm',
  choice: 'working.choice',
  offline: 'working.offline',
} as const satisfies Record<string, MsgKey>;

/** Falls back to the raw status if the relay ever sends one we don't know. */
export const statusText = (s: string): string => (STATUS_KEY[s] ? t(STATUS_KEY[s]) : s);
