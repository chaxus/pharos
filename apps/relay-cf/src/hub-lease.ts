/** Thin CLI lease message handler — keeps lease SQL out of hub.ts. */
import type { CliToRelay, RelayToCli } from '@alixex/agents-protocol';
import type { TaskLeases } from './task-lease.ts';

export function handleCliLease(
  deviceId: string,
  msg: Extract<CliToRelay, { t: 'fleet.lease' }>,
  leases: TaskLeases,
  send: (msg: RelayToCli) => void,
): void {
  leases.reap();
  const ttl = msg.ttlMs ?? 15 * 60_000;
  if (msg.op === 'claim' || msg.op === 'renew') {
    const r = leases.claim(msg.taskId, deviceId, ttl);
    send(
      r.ok
        ? { t: 'fleet.lease.res', taskId: r.taskId, ok: true, until: r.until, holder: r.deviceId }
        : {
            t: 'fleet.lease.res',
            taskId: r.taskId,
            ok: false,
            reason: r.reason,
            ...(r.holder ? { holder: r.holder } : {}),
            ...(r.until ? { until: r.until } : {}),
          },
    );
    return;
  }
  const r = leases.release(msg.taskId, deviceId);
  send(
    r.ok
      ? { t: 'fleet.lease.res', taskId: r.taskId, ok: true, until: r.until, holder: deviceId }
      : {
          t: 'fleet.lease.res',
          taskId: r.taskId,
          ok: false,
          reason: r.reason,
          ...(r.holder ? { holder: r.holder } : {}),
          ...(r.until ? { until: r.until } : {}),
        },
  );
}
