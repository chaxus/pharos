/**
 * NDJSON ACP bridge against the same fake agent fixture as acp.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import type { SessionEvent } from '@alixex/agents-protocol';
import type { BridgeOut } from '../src/acp-bridge.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const BRIDGE = fileURLToPath(new URL('../src/acp-bridge-main.ts', import.meta.url));

function startBridge(): {
  send: (obj: unknown) => void;
  waitFor: (match: (m: BridgeOut) => boolean, label: string) => Promise<BridgeOut>;
  events: SessionEvent[];
  dispose: () => Promise<void>;
} {
  const child = spawn(process.execPath, ['--import', 'tsx', BRIDGE], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const frames: BridgeOut[] = [];
  const waiters: { match: (m: BridgeOut) => boolean; resolve: (m: BridgeOut) => void }[] = [];
  const events: SessionEvent[] = [];

  const rl = createInterface({ input: child.stdout! });
  rl.on('line', (line) => {
    const msg = JSON.parse(line) as BridgeOut;
    frames.push(msg);
    if (msg.op === 'event') events.push(msg.event);
    for (const w of waiters.splice(0)) {
      if (w.match(msg)) w.resolve(msg);
      else waiters.push(w);
    }
  });

  const waitFor = (match: (m: BridgeOut) => boolean, label: string) => {
    const already = frames.find(match);
    if (already) return Promise.resolve(already);
    return new Promise<BridgeOut>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out: ${label}`)), 10_000);
      waiters.push({
        match,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  };

  return {
    send: (obj) => child.stdin!.write(`${JSON.stringify(obj)}\n`),
    waitFor,
    events,
    dispose: async () => {
      child.stdin!.write(`${JSON.stringify({ op: 'dispose' })}\n`);
      await new Promise<void>((resolve) => {
        child.once('exit', () => resolve());
        setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 2000);
      });
      rl.close();
    },
  };
}

describe('acp-bridge NDJSON', () => {
  it('streams a text turn from the fake ACP agent', async () => {
    const b = startBridge();
    try {
      b.send({
        op: 'start',
        sessionId: 'bridge-1',
        cwd: process.cwd(),
        harness: { command: process.execPath, args: [FIXTURE] },
      });
      await b.waitFor((m) => m.op === 'ready', 'ready');
      b.send({ op: 'enqueue', prompt: 'say text' });
      await b.waitFor((m) => m.op === 'event' && m.event.kind === 'result', 'result');
      const text = b.events
        .filter((e) => e.kind === 'text')
        .map((e) => (e.kind === 'text' ? e.text : ''))
        .join('');
      expect(text).toContain('hello world');
    } finally {
      await b.dispose();
    }
  });
});
