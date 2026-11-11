/**
 * Device role within a fleet. Guests may only claim low-trust work and never
 * rewrite autonomy / unlock gates.
 */
import type { FleetConfig } from './types.ts';

export type HostRole = 'primary' | 'worker' | 'guest';

export function hostRole(cfg: FleetConfig): HostRole {
  const r = cfg.host?.role;
  if (r === 'guest' || r === 'worker' || r === 'primary') return r;
  return 'primary';
}

export function isGuest(cfg: FleetConfig): boolean {
  return hostRole(cfg) === 'guest';
}

/** Guests may only take tasks marked trust=low (or listed in host.caps). */
export function guestMayClaim(task: { trust?: string; tags?: string[]; id?: string }, cfg: FleetConfig): boolean {
  if (!isGuest(cfg)) return true;
  if ((task.trust ?? '').toLowerCase() === 'low') return true;
  const caps = cfg.host?.caps ?? [];
  if (!caps.length) return false;
  const tags = new Set((task.tags ?? []).map((t) => t.toLowerCase()));
  if (task.id && caps.includes(task.id)) return true;
  return caps.some((c) => tags.has(c.toLowerCase()));
}
