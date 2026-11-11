/**
 * Wire the fleet workbench into a running device: load config, optional tick.
 * Kept out of index.ts so the agent loop stays about the socket.
 */
import type { FleetConfig } from '@alixex/agents-fleet';
import type { CliToRelay } from '@alixex/agents-protocol';
import { FLEET_HOME, fleetSeeded, loadFleetConfig } from './home.ts';
import { fleetTick, medicOnce } from './tick.ts';
import type { SpoolEntry } from './proposals.ts';

export type FleetRuntime = {
  cfg: FleetConfig;
  seeded: boolean;
  home: string;
  stop: () => void;
};

/**
 * If the fleet home is seeded, start a periodic tick. `dispatch` should create
 * a local session the same way `task.new` does; return false when the socket
 * is down so the tick only journals. `applySpool` drains `agents decide` wire
 * answers written by a separate CLI process. `send` carries lease claims.
 */
export function startFleetRuntime(opts: {
  dispatch: (job: {
    source: string;
    title: string;
    prompt: string;
    agent: string;
    harness: string;
  }) => boolean | Promise<boolean>;
  applySpool?: (entry: SpoolEntry) => boolean;
  send?: (msg: CliToRelay) => boolean;
  intervalMs?: number;
  home?: string;
}): FleetRuntime {
  const home = opts.home ?? FLEET_HOME;
  const seeded = fleetSeeded(home);
  const cfg = loadFleetConfig();
  if (!seeded) {
    return { cfg, seeded: false, home, stop: () => {} };
  }

  const medic = medicOnce(home);
  if (!medic.ok || medic.repaired.length) {
    console.log(medic.detail);
  }
  const intervalMs = opts.intervalMs ?? 60_000;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    void fleetTick({
      cfg: loadFleetConfig(),
      home,
      dispatch: opts.dispatch,
      applySpool: opts.applySpool,
      send: opts.send,
    }).catch((e) => {
      console.error('fleet tick failed:', e instanceof Error ? e.message : e);
    });
  };
  tick();
  const handle = setInterval(tick, intervalMs);
  // Don't keep the process alive solely for the tick — the WebSocket already does.
  handle.unref?.();

  return {
    cfg,
    seeded: true,
    home,
    stop: () => {
      stopped = true;
      clearInterval(handle);
    },
  };
}
