/** IndexedDB —— 照 weread 约定用 ranuts WebDB 声明式建库。 */
import { WebDB } from 'ranuts/utils';

export const db = new WebDB({
  dbName: 'agents',
  version: 1,
  stores: [{ name: 'logs', options: { keyPath: 'id' } }],
});

let opened: Promise<unknown> | null = null;
/** 并发调用共享同一次 open；可 await。 */
export const initDB = (): Promise<unknown> => (opened ??= db.openDataBase());
