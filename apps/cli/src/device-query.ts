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
import { cleanWorktree, inspectWorktree, mergeWorktree, openWorktreePr } from './worktree.ts';
import { verifyWorktree } from './worktree-verify.ts';
import { captureLocalTerminal, listLocalTerminals, sendToLocalTerminal } from './terminal-adopt.ts';
import { captureDisplayJpeg } from './screen-capture.ts';
import { deleteSchedule, loadSchedules, upsertSchedule } from './scheduler.ts';

const HISTORY_KINDS = new Set(['log.index', 'log.read', 'usage.stats']);

export async function handleDeviceQuery(
  msg: Extract<RelayToCli, { t: 'dev.req' }>,
  opts: {
    knownSdkSessionIds: () => Set<string>;
    allowedRoots?: () => string[];
    runScheduleNow?: (id: string) => string | null;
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
      case 'worktree.info': {
        res = { k: 'worktree.info' as const, info: inspectWorktree(msg.req.cwd) };
        break;
      }
      case 'worktree.pr': {
        const pr = openWorktreePr(msg.req.cwd, { title: msg.req.title, body: msg.req.body });
        res = { k: 'worktree.pr' as const, ...pr };
        break;
      }
      case 'worktree.merge': {
        const merged = mergeWorktree(msg.req.cwd);
        res = { k: 'worktree.merge' as const, ...merged };
        break;
      }
      case 'worktree.verify': {
        const verified = verifyWorktree(msg.req.cwd, { command: msg.req.command });
        res = { k: 'worktree.verify' as const, ...verified };
        break;
      }
      case 'worktree.clean': {
        const cleaned = cleanWorktree(msg.req.cwd);
        res = { k: 'worktree.clean' as const, ...cleaned };
        break;
      }
      case 'term.list': {
        res = { k: 'term.list' as const, panes: listLocalTerminals() };
        break;
      }
      case 'term.capture': {
        const output = captureLocalTerminal(msg.req.backend, msg.req.target, msg.req.lines);
        res = { k: 'term.capture' as const, backend: msg.req.backend, target: msg.req.target, output };
        break;
      }
      case 'term.send': {
        sendToLocalTerminal(msg.req.backend, msg.req.target, msg.req.text, msg.req.enter ?? true);
        res = { k: 'term.send' as const, ok: true };
        break;
      }
      case 'screen.capture': {
        const cap = captureDisplayJpeg({ maxWidth: msg.req.maxWidth });
        res = { k: 'screen.capture' as const, ...cap };
        break;
      }
      case 'schedule.list': {
        res = { k: 'schedule.list' as const, tasks: loadSchedules() };
        break;
      }
      case 'schedule.save': {
        res = { k: 'schedule.save' as const, task: upsertSchedule(msg.req.task) };
        break;
      }
      case 'schedule.delete': {
        res = { k: 'schedule.delete' as const, ok: deleteSchedule(msg.req.id) };
        break;
      }
      case 'schedule.runNow': {
        const sessionId = opts.runScheduleNow?.(msg.req.id) ?? undefined;
        res = { k: 'schedule.runNow' as const, ok: Boolean(sessionId), ...(sessionId ? { sessionId } : {}) };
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
