/**
 * Answer a log / usage / fleet-file query against this machine.
 *
 * Failures come back as a `dev.res` carrying an error rather than as a thrown
 * exception, because the browser is sitting on a pending request either way and a
 * silent drop would leave it spinning forever.
 *
 * log.index / log.read / usage.stats require the history consent token; fleet
 * list/read/write stay ungated.
 */
import type { CliToRelay, RelayToCli } from '@alixex/agents-protocol';
import { logIndex, logRead, usageStats } from './transcripts.ts';
import { assertHistoryAccess } from './history-token.ts';
import { defaultSpillDir, workspaceList, workspaceRead } from './spill.ts';

const HISTORY_KINDS = new Set(['log.index', 'log.read', 'usage.stats']);

export async function handleDeviceQuery(
  msg: Extract<RelayToCli, { t: 'dev.req' }>,
  opts: {
    knownSdkSessionIds: () => Set<string>;
    allowedRoots?: () => string[];
    reply: (msg: CliToRelay) => void;
  },
): Promise<void> {
  try {
    if (HISTORY_KINDS.has(msg.req.k)) {
      assertHistoryAccess('token' in msg.req ? msg.req.token : undefined);
    }
    let res;
    switch (msg.req.k) {
      case 'log.index':
        res = await logIndex(msg.req.limit, opts.knownSdkSessionIds());
        break;
      case 'log.read':
        res = await logRead(msg.req.path, msg.req.cursor);
        break;
      case 'usage.stats':
        res = await usageStats(msg.req.sinceDays);
        break;
      case 'fleet.list': {
        const { ensureChannelsDir, fleetList } = await import('./fleet/files.ts');
        ensureChannelsDir();
        res = { k: 'fleet.list' as const, entries: fleetList(msg.req.dir) };
        break;
      }
      case 'fleet.read': {
        const { fleetRead } = await import('./fleet/files.ts');
        const file = fleetRead(msg.req.path);
        res = { k: 'fleet.read' as const, path: file.path, content: file.content };
        break;
      }
      case 'fleet.write': {
        const { fleetWrite } = await import('./fleet/files.ts');
        const written = fleetWrite(msg.req.path, msg.req.content);
        res = { k: 'fleet.write' as const, path: written.path, bytes: written.bytes };
        break;
      }
      case 'fs.list': {
        const roots = opts.allowedRoots?.() ?? [process.cwd()];
        const listed = workspaceList(msg.req.root, msg.req.rel, roots);
        res = { k: 'fs.list' as const, ...listed };
        break;
      }
      case 'fs.read': {
        const roots = [...(opts.allowedRoots?.() ?? [process.cwd()]), defaultSpillDir()];
        const read = workspaceRead(msg.req.path, roots, msg.req.maxBytes);
        res = { k: 'fs.read' as const, ...read };
        break;
      }
    }
    opts.reply({ t: 'dev.res', reqId: msg.reqId, res });
  } catch (e) {
    opts.reply({
      t: 'dev.res',
      reqId: msg.reqId,
      res: { k: 'error', message: e instanceof Error ? e.message : String(e) },
    });
  }
}
