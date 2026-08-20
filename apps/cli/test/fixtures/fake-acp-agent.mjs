/**
 * A minimal ACP agent, hand-rolled over newline-delimited JSON-RPC on stdio.
 *
 * Deliberately not built on the ACP SDK's server class: the point is to prove our client
 * against a plain JSON peer, the way a real third-party harness is. What it does is driven by
 * the prompt text, so one fixture covers every case:
 *
 *   "text"    stream two message chunks, then end the turn
 *   "think"   stream a reasoning chunk, then a message chunk
 *   "plan"    send a plan update
 *   "tool"    send a tool call and its completed result
 *   "ask"     request permission, then report which option came back
 *   "hang"    never answer, so cancellation has something to cancel
 */
import { createInterface } from 'node:readline';

const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const notify = (sessionId, update) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });

/** Outstanding agent→client requests, keyed by the id we minted. */
const pending = new Map();
let nextId = 1000;

function request(method, params) {
  const id = nextId++;
  send({ jsonrpc: '2.0', id, method, params });
  return new Promise((resolve) => pending.set(id, resolve));
}

let cancelled = false;
/** Resolved by session/cancel, so a turn that waits for one does not poll a flag. */
let onCancel = null;

async function runPrompt(sessionId, text) {
  cancelled = false;
  onCancel = null;
  if (text.includes('think')) {
    notify(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'weighing options' } });
  }
  if (text.includes('plan')) {
    notify(sessionId, {
      sessionUpdate: 'plan',
      entries: [
        { content: 'read the file', status: 'completed', priority: 'high' },
        { content: 'write the patch', status: 'in_progress', priority: 'high' },
      ],
    });
  }
  if (text.includes('tool')) {
    notify(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId: 'call-1',
      title: 'Bash',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'ls -la' },
    });
    notify(sessionId, {
      sessionUpdate: 'tool_call_update',
      toolCallId: 'call-1',
      status: 'completed',
      content: [{ type: 'content', content: { type: 'text', text: 'total 0' } }],
    });
  }
  if (text.includes('ask')) {
    const outcome = await request('session/request_permission', {
      sessionId,
      toolCall: { toolCallId: 'call-2', title: 'Bash', kind: 'execute', rawInput: { command: 'rm -rf build' } },
      options: [
        { optionId: 'allow-once', name: 'Allow', kind: 'allow_once' },
        { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
      ],
    });
    const picked = outcome?.outcome?.outcome === 'selected' ? outcome.outcome.optionId : 'cancelled';
    notify(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `picked:${picked}` } });
  }
  if (text.includes('hang')) {
    // Announce a tool call first: it is the one update our client forwards immediately, so a
    // test can tell "the prompt is in flight" apart from "the harness is still booting".
    notify(sessionId, {
      sessionUpdate: 'tool_call',
      toolCallId: 'call-hang',
      title: 'Sleep',
      kind: 'execute',
      status: 'pending',
      rawInput: { command: 'sleep forever' },
    });
    // Settle only when cancelled, so the test can prove session/cancel lands.
    // The flag is checked first on purpose: a cancel that arrives before we get here would
    // otherwise resolve nothing and hang the turn forever.
    if (!cancelled) await new Promise((resolve) => (onCancel = resolve));
    onCancel = null;
    return 'cancelled';
  }
  if (text.includes('text') || text.includes('ask')) {
    notify(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hello ' } });
    notify(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'world' } });
  }
  return 'end_turn';
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  // A response to something we asked.
  if (msg.id !== undefined && msg.method === undefined) {
    const resolve = pending.get(msg.id);
    if (resolve) {
      pending.delete(msg.id);
      resolve(msg.result);
    }
    return;
  }

  const reply = (result) => send({ jsonrpc: '2.0', id: msg.id, result });

  switch (msg.method) {
    case 'initialize':
      reply({ protocolVersion: 1, agentCapabilities: {}, authMethods: [] });
      break;
    case 'session/new':
      reply({ sessionId: 'fake-session-1' });
      break;
    case 'session/prompt': {
      const text = (msg.params.prompt ?? []).map((b) => b.text ?? '').join('');
      const stopReason = await runPrompt(msg.params.sessionId, text);
      reply({ stopReason });
      break;
    }
    case 'session/cancel':
      cancelled = true;
      onCancel?.();
      onCancel = null;
      break;
    default:
      if (msg.id !== undefined)
        send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'no such method' } });
  }
});
