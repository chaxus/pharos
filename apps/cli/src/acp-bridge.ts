/**
 * NDJSON bridge: stdin commands → AcpSessionHost → stdout events.
 *
 * The Rust macOS host owns the process; this file is the temporary Node helper that reuses
 * the proven ACP adapter without reimplementing JSON-RPC in Rust yet. One line in, one line
 * out, so a non-TS supervisor can drive DeepSeek harness (or the fake ACP fixture) the same way.
 *
 * Protocol (UTF-8, one JSON object per line):
 *   → { "op": "start", "sessionId", "cwd", "harness": { "command", "args"?, "env"?, "capabilities"? } }
 *   → { "op": "enqueue", "prompt" }
 *   → { "op": "decide", "requestId", "allow" }
 *   → { "op": "stop" }
 *   → { "op": "dispose" }
 *   ← { "op": "ready" }
 *   ← { "op": "event", "event": SessionEvent }
 *   ← { "op": "error", "message" }
 */
import { createInterface } from 'node:readline';
import type { SessionEvent } from '@alixex/agents-protocol';
import { AcpSessionHost, type AcpHarness } from './acp.ts';

export type BridgeIn =
  | { op: 'start'; sessionId: string; cwd: string; harness: AcpHarness }
  | { op: 'enqueue'; prompt: string }
  | { op: 'decide'; requestId: string; allow: boolean }
  | { op: 'stop' }
  | { op: 'dispose' };

export type BridgeOut =
  | { op: 'ready' }
  | { op: 'event'; event: SessionEvent }
  | { op: 'error'; message: string };

function write(msg: BridgeOut): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function fail(message: string): void {
  write({ op: 'error', message });
}

export async function runBridge(
  input: NodeJS.ReadableStream = process.stdin,
  emit: (msg: BridgeOut) => void = write,
): Promise<void> {
  let host: AcpSessionHost | null = null;
  const rl = createInterface({ input, crlfDelay: Infinity });

  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let msg: BridgeIn;
    try {
      msg = JSON.parse(trimmed) as BridgeIn;
    } catch {
      emit({ op: 'error', message: 'invalid json' });
      continue;
    }

    try {
      switch (msg.op) {
        case 'start': {
          if (host) {
            await host.dispose();
            host = null;
          }
          host = new AcpSessionHost({
            sessionId: msg.sessionId,
            cwd: msg.cwd,
            harness: msg.harness,
            emit: (event) => emit({ op: 'event', event }),
          });
          emit({ op: 'ready' });
          break;
        }
        case 'enqueue': {
          if (!host) {
            emit({ op: 'error', message: 'not started' });
            break;
          }
          host.enqueue(msg.prompt);
          break;
        }
        case 'decide': {
          if (!host) {
            emit({ op: 'error', message: 'not started' });
            break;
          }
          host.decide(msg.requestId, msg.allow);
          break;
        }
        case 'stop': {
          if (!host) {
            emit({ op: 'error', message: 'not started' });
            break;
          }
          await host.stop();
          break;
        }
        case 'dispose': {
          if (host) {
            await host.dispose();
            host = null;
          }
          return;
        }
        default:
          emit({ op: 'error', message: `unknown op: ${(msg as { op: string }).op}` });
      }
    } catch (e) {
      emit({ op: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  if (host) await host.dispose();
}

/** CLI entry when launched from `acp-bridge-main.ts`. */
export async function main(): Promise<void> {
  process.stdout.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EPIPE') process.exit(0);
  });
  try {
    await runBridge();
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
