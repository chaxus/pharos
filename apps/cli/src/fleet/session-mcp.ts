/**
 * Build the SDK / ACP mcpServers entry for the fleet brain.
 * Opt out with `brain.mcp: false` in fleet/config.json.
 */
import type { FleetConfig } from '@alixex/agents-fleet';
import { FLEET_HOME, fleetSeeded } from './home.ts';
import { fleetBrainMcpLaunch } from './mcp-stdio.ts';

export function fleetBrainEnabled(cfg: FleetConfig, home = FLEET_HOME): boolean {
  if (!fleetSeeded(home)) return false;
  if (cfg.brain?.mcp === false) return false;
  // SessionHost/ACP without a loaded fleet config stay pin-clean (unit tests).
  if (!cfg.brain && !cfg.autonomy && !cfg.dispatch && !cfg.host) return false;
  return true;
}

/** Claude Agent SDK shape: Record name → stdio config. */
export function sdkFleetMcpServers(
  cfg: FleetConfig,
  home = FLEET_HOME,
): Record<string, { command: string; args: string[]; env?: Record<string, string> }> | undefined {
  if (!fleetBrainEnabled(cfg, home)) return undefined;
  const launch = fleetBrainMcpLaunch(home);
  return { 'agents-fleet': launch };
}

/** ACP newSession shape: stdio servers with env as `{name,value}[]`. */
export function acpFleetMcpServers(
  cfg: FleetConfig,
  home = FLEET_HOME,
): Array<{
  name: string;
  command: string;
  args: string[];
  env: Array<{ name: string; value: string }>;
}> {
  if (!fleetBrainEnabled(cfg, home)) return [];
  const launch = fleetBrainMcpLaunch(home);
  return [
    {
      name: 'agents-fleet',
      command: launch.command,
      args: launch.args,
      env: Object.entries(launch.env).map(([name, value]) => ({ name, value })),
    },
  ];
}
