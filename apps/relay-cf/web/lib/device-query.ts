/**
 * Request/response over the relay socket, which is otherwise one-way fan-out.
 *
 * Log and token queries are the only place the browser asks the device a question and
 * waits for an answer. Each carries a `reqId` the device echoes back; this module keeps
 * the promise for it and hands the reply to whoever asked.
 *
 * Every query is timed out. The relay parks a request against the asking socket and does
 * not itself expire anything, so a device that accepts a query and then goes away would
 * otherwise leave the page spinning with no way back.
 */
import { base64ToBytes, concatBytes, deferred, withTimeout } from 'ranuts/utils';
import type { DeviceRequest, DeviceResponse, WebToRelayCtl } from '@alixex/agents-protocol';
import { getHistoryToken } from './history-token.ts';

const QUERY_TIMEOUT_MS = 45_000;

/** Attach the stored history token on log / usage queries (fleet stays ungated). */
export function withHistoryToken<T extends DeviceRequest>(req: T): T {
  if (req.k !== 'log.index' && req.k !== 'log.read' && req.k !== 'usage.stats') return req;
  const token = getHistoryToken();
  return token ? ({ ...req, token } as T) : req;
}

export interface DeviceQueries {
  /** Ask the device something. Rejects on timeout; resolves with `k: 'error'` on a device-side failure. */
  ask: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
  /** Called by the store when a `dev.res` frame arrives. */
  settle: (reqId: string, res: DeviceResponse) => void;
}

export function createDeviceQueries(send: (msg: WebToRelayCtl) => void): DeviceQueries {
  const pending = new Map<string, (res: DeviceResponse) => void>();

  return {
    ask(deviceId, req) {
      const reqId = crypto.randomUUID();
      const slot = deferred<DeviceResponse>();
      pending.set(reqId, slot.resolve);
      send({ t: 'dev.req', deviceId, reqId, req: withHistoryToken(req) });
      return withTimeout(slot.promise, QUERY_TIMEOUT_MS, {
        message: 'the device did not answer',
        onTimeout: () => pending.delete(reqId),
      });
    },

    settle(reqId, res) {
      const resolve = pending.get(reqId);
      if (resolve) {
        pending.delete(reqId);
        resolve(res);
      }
    },
  };
}

/** Pull a whole transcript across, chunk by chunk. `onProgress` gets a 0–1 fraction. */
export async function readTranscript(
  queries: DeviceQueries,
  deviceId: string,
  path: string,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const parts: Uint8Array[] = [];
  let cursor: number | null = 0;
  let total = 0;
  let received = 0;

  while (cursor !== null) {
    const res = await queries.ask(deviceId, { k: 'log.read', path, cursor });
    if (res.k === 'error') throw new Error(res.message);
    if (res.k !== 'log.read') throw new Error('unexpected reply');

    const bytes = base64ToBytes(res.chunk);
    parts.push(bytes);

    total = res.totalBytes;
    received += bytes.length;
    onProgress?.(total > 0 ? received / total : 1);
    cursor = res.nextCursor;
  }

  // Join first, decode once: a multi-byte character can straddle a chunk boundary, and
  // decoding per chunk would turn it into replacement characters.
  return new TextDecoder().decode(concatBytes(parts));
}
