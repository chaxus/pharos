/**
 * Client-side waiters for `fleet.lease.res` (correlated by taskId).
 */
import { deferred, withTimeoutFallback } from 'ranuts/utils';
import type { CliToRelay, RelayToCli } from '@alixex/agents-protocol';
import { isLeaseResponse, leaseClaimFrame, type LeaseResponse } from './claim.ts';

export type { LeaseResponse };
export { isLeaseResponse };

const waiters = new Map<string, (res: LeaseResponse) => void>();

/** Feed a relay frame into any waiter. Returns true when consumed. */
export function resolveLeaseResponse(msg: RelayToCli): boolean {
  if (msg.t !== 'fleet.lease.res') return false;
  const resolve = waiters.get(msg.taskId);
  if (!resolve) return false;
  waiters.delete(msg.taskId);
  resolve(msg);
  return true;
}

/**
 * Claim a task lease on the Durable Object. When `send` cannot reach the
 * relay, returns a synthetic ok so a single-device offline tick can still work
 * (multi-device safety requires a live socket).
 */
export async function claimTaskLease(
  taskId: string,
  send: (msg: CliToRelay) => boolean,
  opts?: { ttlMs?: number; timeoutMs?: number },
): Promise<LeaseResponse> {
  const pending = deferred<LeaseResponse>();
  waiters.set(taskId, pending.resolve);
  const sent = send(leaseClaimFrame(taskId, opts?.ttlMs));
  if (!sent) {
    waiters.delete(taskId);
    return { t: 'fleet.lease.res', taskId, ok: true, until: Date.now() + (opts?.ttlMs ?? 15 * 60_000) };
  }
  const res = await withTimeoutFallback(pending.promise, opts?.timeoutMs ?? 8_000, null, () => waiters.delete(taskId));
  if (!res) return { t: 'fleet.lease.res', taskId, ok: false, reason: 'timeout' };
  return res;
}
