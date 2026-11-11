/**
 * Fleet workbench files on the device (memory / channels / policies) via dev.req.
 */
import { signal } from 'ranui/builder';
import message from 'ranui/message';
import { createDeviceQueries } from './lib/device-query.ts';
import type { DeviceSummary, FleetListEntry, WebToRelayCtl } from '@alixex/agents-protocol';

export function createFleetStore(send: (msg: WebToRelayCtl) => void) {
  const queries = createDeviceQueries(send);
  const [device, setDevice] = signal<DeviceSummary | null>(null);
  const [dir, setDir] = signal<string>('memory');
  const [entries, setEntries] = signal<FleetListEntry[]>([]);
  const [path, setPath] = signal<string>('');
  const [content, setContent] = signal<string>('');
  const [loading, setLoading] = signal<boolean>(false);

  function settle(reqId: string, res: Parameters<typeof queries.settle>[1]): void {
    queries.settle(reqId, res);
  }

  async function list(d = dir()): Promise<void> {
    const id = device()?.id;
    if (!id) return;
    setLoading(true);
    try {
      const res = await queries.ask(id, { k: 'fleet.list', dir: d });
      if (res.k === 'error') {
        message?.error(res.message);
        return;
      }
      if (res.k === 'fleet.list') setEntries(res.entries);
    } catch (e) {
      message?.error(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function openFile(p: string): Promise<void> {
    const id = device()?.id;
    if (!id) return;
    setLoading(true);
    try {
      const res = await queries.ask(id, { k: 'fleet.read', path: p });
      if (res.k === 'error') {
        message?.error(res.message);
        return;
      }
      if (res.k === 'fleet.read') {
        setPath(res.path);
        setContent(res.content);
      }
    } catch (e) {
      message?.error(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function save(): Promise<void> {
    const id = device()?.id;
    const p = path();
    if (!id || !p) return;
    setLoading(true);
    try {
      const res = await queries.ask(id, { k: 'fleet.write', path: p, content: content() });
      if (res.k === 'error') {
        message?.error(res.message);
        return;
      }
      message?.info('Saved');
      await list();
    } catch (e) {
      message?.error(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  function bindDevice(d: DeviceSummary | null): void {
    setDevice(d);
    setEntries([]);
    setPath('');
    setContent('');
    if (d) void list('memory');
  }

  return {
    device,
    dir,
    setDir,
    entries,
    path,
    setPath,
    content,
    setContent,
    loading,
    list,
    openFile,
    save,
    bindDevice,
    settle,
  };
}

export type FleetStore = ReturnType<typeof createFleetStore>;
