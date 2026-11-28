/**
 * State for the logs and token-usage screen.
 *
 * Kept apart from the main store because it is a self-contained slice: it owns the
 * request/response channel to the device and nothing else in the app reads its state.
 *
 * Nothing here is cached across opens. Both answers come from files on the device that
 * change while you are looking at them, and a stale token total is worse than a spinner.
 */
import { signal } from 'ranui/builder';
import message from 'ranui/message';
import { t } from './lib/i18n.ts';
import { createDeviceQueries, readTranscript } from './lib/device-query.ts';
import { isHistoryAccessError, promptHistoryToken } from './lib/history-token.ts';
import { transcriptToMarkdown, usageToCsv, download, exportFilename } from './lib/export.ts';
import type { DeviceSummary, TranscriptEntry, UsageRow, WebToRelayCtl, DeviceResponse } from '@alixex/agents-protocol';

export type LogsTab = 'usage' | 'logs';
export type ExportFormat = 'markdown' | 'jsonl';

/** Windows offered on the usage screen. */
export const USAGE_WINDOWS = [1, 7, 30, 90] as const;

export function createLogsStore(send: (msg: WebToRelayCtl) => void) {
  const queries = createDeviceQueries(send);

  const [logsFor, setLogsFor] = signal<DeviceSummary | null>(null);
  const [tab, setTab] = signal<LogsTab>('usage');
  const [usageRows, setUsageRows] = signal<UsageRow[]>([]);
  const [entries, setEntries] = signal<TranscriptEntry[]>([]);
  const [loading, setLoading] = signal<boolean>(false);
  const [sinceDays, setSinceDays] = signal<number>(7);
  /** Set when the device capped its own scan, so the numbers are a floor rather than a total. */
  const [partial, setPartial] = signal<boolean>(false);
  /** 0–1 while a transcript is streaming across; null when nothing is exporting. */
  const [exporting, setExporting] = signal<number | null>(null);

  const deviceId = (): string | null => logsFor()?.id ?? null;

  /** Run a device query with the spinner and the error toast wired up once. */
  async function run<T extends DeviceResponse['k']>(
    req: Parameters<typeof queries.ask>[1],
    kind: T,
  ): Promise<Extract<DeviceResponse, { k: T }> | null> {
    const id = deviceId();
    if (!id) return null;
    setLoading(true);
    try {
      let res = await queries.ask(id, req);
      // Magpie-style consent: device rejected history access → prompt, store, retry once.
      if (res.k === 'error' && isHistoryAccessError(res.message) && promptHistoryToken()) {
        res = await queries.ask(id, req);
      }
      if (res.k === 'error') {
        message?.error(res.message);
        return null;
      }
      return res.k === kind ? (res as Extract<DeviceResponse, { k: T }>) : null;
    } catch (e) {
      message?.error(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      setLoading(false);
    }
  }

  async function loadUsage(): Promise<void> {
    const res = await run({ k: 'usage.stats', sinceDays: sinceDays() }, 'usage.stats');
    if (!res) return;
    setUsageRows(res.rows);
    setPartial(res.truncated);
  }

  async function loadLogs(): Promise<void> {
    const res = await run({ k: 'log.index' }, 'log.index');
    if (res) setEntries(res.entries);
  }

  function open(device: DeviceSummary): void {
    setLogsFor(device);
    setTab('usage');
    setUsageRows([]);
    setEntries([]);
    setPartial(false);
    void loadUsage();
  }

  function close(): void {
    setLogsFor(null);
  }

  function switchTab(next: LogsTab): void {
    setTab(next);
    if (next === 'usage' && !usageRows().length) void loadUsage();
    if (next === 'logs' && !entries().length) void loadLogs();
  }

  function setWindow(days: number): void {
    setSinceDays(days);
    void loadUsage();
  }

  /** Pull one transcript off the device and hand it to the browser as a file. */
  async function exportEntry(entry: TranscriptEntry, format: ExportFormat): Promise<void> {
    const id = deviceId();
    if (id === null || exporting() !== null) return;
    setExporting(0);
    try {
      let raw: string;
      try {
        raw = await readTranscript(queries, id, entry.path, setExporting);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!isHistoryAccessError(msg) || !promptHistoryToken()) throw e;
        raw = await readTranscript(queries, id, entry.path, setExporting);
      }
      if (format === 'jsonl') {
        await download(exportFilename(entry.title, 'jsonl'), raw, 'application/x-ndjson');
      } else {
        const { markdown } = transcriptToMarkdown(raw, entry.title);
        await download(exportFilename(entry.title, 'md'), markdown, 'text/markdown');
      }
      message?.success(t('logs.exported'));
    } catch (e) {
      message?.error(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(null);
    }
  }

  /** The token table as CSV — the whole point of a report is getting it somewhere else. */
  function exportUsage(): void {
    const rows = usageRows();
    if (!rows.length) return;
    // Called straight from a click, so the save-location picker still has its user gesture.
    // Not awaited — the caller is a click handler — but a rejection has to surface somewhere,
    // or a failed save looks exactly like a successful one.
    void download(
      exportFilename(`usage-${sinceDays()}d`, 'csv'),
      usageToCsv(rows as unknown as Array<Record<string, string | number>>),
      'text/csv',
    ).catch((e: unknown) => message?.error(e instanceof Error ? e.message : String(e)));
  }

  return {
    logsFor,
    tab,
    usageRows,
    entries,
    loading,
    sinceDays,
    partial,
    exporting,
    settle: queries.settle,
    open,
    close,
    switchTab,
    setWindow,
    loadUsage,
    loadLogs,
    exportEntry,
    exportUsage,
  };
}
