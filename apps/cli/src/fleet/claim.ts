/**
 * Ask the relay Durable Object for a task lease before starting work.
 * The caller owns the WebSocket send/wait; this only shapes the frames.
 */
import type { CliToRelay, RelayToCli } from '@alixex/agents-protocol';

export type LeaseRequest = Extract<CliToRelay, { t: 'fleet.lease' }>;
export type LeaseResponse = Extract<RelayToCli, { t: 'fleet.lease.res' }>;

export function leaseClaimFrame(taskId: string, ttlMs = 15 * 60_000): LeaseRequest {
  return { t: 'fleet.lease', op: 'claim', taskId, ttlMs };
}

export function leaseRenewFrame(taskId: string, ttlMs = 15 * 60_000): LeaseRequest {
  return { t: 'fleet.lease', op: 'renew', taskId, ttlMs };
}

export function leaseReleaseFrame(taskId: string): LeaseRequest {
  return { t: 'fleet.lease', op: 'release', taskId };
}

export function isLeaseResponse(msg: RelayToCli, taskId: string): msg is LeaseResponse {
  return msg.t === 'fleet.lease.res' && msg.taskId === taskId;
}
