/** 命令日志存储（IndexedDB `logs` 表）。含输入、输出、设备、时间。 */
import { db, initDB } from '@/store/index';

export interface LogEntry {
  id: string; // keyPath
  ts: number;
  deviceId: string;
  deviceName: string;
  input: string;
  output: string;
  exitCode?: number;
}

const store = db.collection<LogEntry>('logs');

export async function appendLog(e: LogEntry): Promise<void> {
  await initDB();
  await store.put(e);
}

export async function allLogs(): Promise<LogEntry[]> {
  await initDB();
  // WebDB 只暴露整表读，排序在内存里做（个人规模足够）。
  return (await store.all()).sort((a, b) => b.ts - a.ts);
}

export async function clearLogs(): Promise<void> {
  await initDB();
  await store.clear();
}
