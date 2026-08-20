/**
 * The ACP harness adapter, against a real subprocess speaking real JSON-RPC.
 *
 * The case that matters most is approval: routing a tool-call approval to a phone is the one
 * thing this project does that the harnesses do not, and on this transport it is a
 * request/response pair rather than a callback. If it ever stops round-tripping, a dsh session
 * silently becomes an unsupervised one — which is exactly the failure that would not look like
 * a failure, so it is pinned here end to end: the agent asks, the event reaches the feed, a
 * decision goes back in, and the agent reports which option it actually received.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import type { SessionEvent } from '@alixex/agents-protocol';
import { AcpSessionHost, acpCapabilities, DEFAULT_ACP_CAPABILITIES } from '../src/acp.ts';

const FIXTURE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));

const hosts: AcpSessionHost[] = [];

afterEach(async () => {
  // Every host owns a subprocess; a leaked one keeps the test runner alive.
  await Promise.all(hosts.splice(0).map((h) => h.dispose()));
});

interface Harnessed {
  host: AcpSessionHost;
  events: SessionEvent[];
  /** Resolve once an event the predicate accepts has been emitted. */
  waitFor: (match: (e: SessionEvent) => boolean, label: string) => Promise<SessionEvent>;
}

function startHost(overrides: Partial<ConstructorParameters<typeof AcpSessionHost>[0]> = {}): Harnessed {
  const events: SessionEvent[] = [];
  const waiters: { match: (e: SessionEvent) => boolean; resolve: (e: SessionEvent) => void }[] = [];

  const host = new AcpSessionHost({
    sessionId: 's1',
    cwd: process.cwd(),
    harness: { command: process.execPath, args: [FIXTURE] },
    emit: (event) => {
      events.push(event);
      for (const waiter of waiters.splice(0)) {
        if (waiter.match(event)) waiter.resolve(event);
        else waiters.push(waiter);
      }
    },
    ...overrides,
  });
  hosts.push(host);

  const waitFor = (match: (e: SessionEvent) => boolean, label: string): Promise<SessionEvent> => {
    const already = events.find(match);
    if (already) return Promise.resolve(already);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), 10_000);
      waiters.push({
        match,
        resolve: (e) => {
          clearTimeout(timer);
          resolve(e);
        },
      });
    });
  };

  return { host, events, waitFor };
}

const textOf = (e: SessionEvent): string => (e.kind === 'text' || e.kind === 'thinking' ? e.text : '');

describe('capabilities', () => {
  it('promises only approvals until the device says otherwise', () => {
    expect(acpCapabilities({ command: 'x' })).toEqual(DEFAULT_ACP_CAPABILITIES);
    expect(DEFAULT_ACP_CAPABILITIES.approvals).toBe(true);
    // Claiming these would make the browser render panels the harness never fills.
    expect(DEFAULT_ACP_CAPABILITIES.resume).toBe(false);
    expect(DEFAULT_ACP_CAPABILITIES.toolActivity).toBe(false);
  });

  it('takes what the device declares', () => {
    expect(acpCapabilities({ command: 'x', capabilities: { toolActivity: true } }).toolActivity).toBe(true);
  });
});

describe('AcpSessionHost', () => {
  it('streams assistant text and settles the turn', async () => {
    const { host, events, waitFor } = startHost();
    host.enqueue('say text');
    await waitFor((e) => e.kind === 'result', 'result');

    // Chunks are buffered rather than forwarded one by one: each event is a stored row on
    // the relay, and "hello " / "world" arriving separately costs two of them for nothing.
    const text = events
      .filter((e) => e.kind === 'text')
      .map(textOf)
      .join('');
    expect(text).toContain('hello world');
    expect(events.filter((e) => e.kind === 'text')).toHaveLength(1);
    expect(events.find((e) => e.kind === 'result')).toMatchObject({ ok: true });
  });

  it('round-trips an approval and tells the agent which option won', async () => {
    const { host, events, waitFor } = startHost();
    host.enqueue('ask please');

    const asked = await waitFor((e) => e.kind === 'permission', 'permission request');
    expect(asked).toMatchObject({ kind: 'permission', req: { summary: 'rm -rf build' } });
    const requestId = asked.kind === 'permission' ? asked.req.requestId : '';

    host.decide(requestId, true);
    await waitFor((e) => e.kind === 'result', 'result');

    expect(events.find((e) => e.kind === 'decision')).toMatchObject({ requestId, allow: true });
    // The agent echoes the option id it received, so this asserts the far side of the wire,
    // not just that we sent something.
    expect(
      events
        .filter((e) => e.kind === 'text')
        .map(textOf)
        .join(''),
    ).toContain('picked:allow-once');
  });

  it('sends the reject option when the answer is no', async () => {
    const { host, events, waitFor } = startHost();
    host.enqueue('ask please');
    const asked = await waitFor((e) => e.kind === 'permission', 'permission request');
    host.decide(asked.kind === 'permission' ? asked.req.requestId : '', false);
    await waitFor((e) => e.kind === 'result', 'result');
    expect(
      events
        .filter((e) => e.kind === 'text')
        .map(textOf)
        .join(''),
    ).toContain('picked:reject-once');
  });

  it('reports reasoning apart from the reply', async () => {
    const { host, events, waitFor } = startHost();
    host.enqueue('think then text');
    await waitFor((e) => e.kind === 'result', 'result');
    expect(events.find((e) => e.kind === 'thinking')).toMatchObject({ text: 'weighing options' });
    // Reasoning must not leak into the reply: they render in different places.
    expect(
      events
        .filter((e) => e.kind === 'text')
        .map(textOf)
        .join(''),
    ).not.toContain('weighing options');
  });

  it('carries a plan as a whole snapshot', async () => {
    const { host, waitFor } = startHost();
    host.enqueue('plan it');
    const plan = await waitFor((e) => e.kind === 'plan', 'plan');
    expect(plan).toMatchObject({
      kind: 'plan',
      entries: [
        { title: 'read the file', status: 'completed' },
        { title: 'write the patch', status: 'in_progress' },
      ],
    });
  });

  it('pairs a tool call with its result', async () => {
    const { host, events, waitFor } = startHost();
    host.enqueue('tool time');
    await waitFor((e) => e.kind === 'result', 'result');
    const call = events.find((e) => e.kind === 'tool');
    const output = events.find((e) => e.kind === 'toolResult');
    expect(call).toMatchObject({ tool: 'Bash', summary: 'ls -la', id: 'call-1' });
    expect(output).toMatchObject({ id: 'call-1', ok: true, output: 'total 0' });
  });

  it('cancels a turn that is already in flight', async () => {
    const { host, events, waitFor } = startHost();
    host.enqueue('hang around');
    // The tool row proves the prompt reached the agent; a `running` status would only prove
    // the device queued it, and stopping then exercises a different path (below).
    await waitFor((e) => e.kind === 'tool', 'the turn to be in flight');
    await host.stop();
    await waitFor((e) => e.kind === 'result', 'result');
    expect(events.find((e) => e.kind === 'result')).toMatchObject({ ok: false, summary: 'Cancelled' });
  });

  it('cancels a turn stopped while the harness is still booting', async () => {
    // The window someone actually hits: a harness slow to start is why they reached for stop.
    // Before this was handled, the cancel went nowhere and the turn ran to completion.
    const { host, events, waitFor } = startHost();
    host.enqueue('hang around');
    await host.stop();
    await waitFor((e) => e.kind === 'status' && e.status === 'interrupted', 'interrupted');
    // Nothing was ever prompted, so no tool row and no result can appear afterwards.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(events.find((e) => e.kind === 'result')).toBeUndefined();
  });

  it('says a revived session lost its context instead of implying continuity', async () => {
    const { host, waitFor } = startHost({ revived: true });
    host.enqueue('say text');
    const notice = await waitFor(
      (e) => e.kind === 'status' && typeof e.detail === 'string' && e.detail.includes('fresh one'),
      'fresh-context notice',
    );
    expect(notice).toMatchObject({ kind: 'status' });
  });

  it('surfaces why a harness that cannot start did not start', async () => {
    const { host, waitFor } = startHost({
      harness: {
        command: process.execPath,
        args: ['-e', 'process.stderr.write("boom: bad cordis.yml\\n");process.exit(3)'],
      },
    });
    host.enqueue('say text');
    const failed = await waitFor((e) => e.kind === 'status' && e.status === 'error', 'error status');
    // The reason has to reach the phone: "the agent never answered" sends someone to the
    // wrong place entirely.
    expect(failed.kind === 'status' && failed.detail).toContain('boom: bad cordis.yml');
  });
});
