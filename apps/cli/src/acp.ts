/**
 * AcpSessionHost — hosts one agents session on a harness that speaks the
 * [Agent Client Protocol](https://agentclientprotocol.com) over stdio.
 *
 * DeepSeek Harness is the first one configured here, but nothing in this file names it: the
 * device owns the launch command, so any ACP agent works and none of them can be pinned by a
 * release of ours. That matters because the harnesses worth driving are young — DeepSeek
 * Harness ships as a developer preview that says outright it will break compatibility — and a
 * launch command in a config file is a thing its owner can fix in a minute.
 *
 * The public shape matches SessionHost exactly (`enqueue` / `decide` / `stop`), so the CLI
 * holds either kind in one map and the rest of the device does not branch on harness.
 *
 * What ACP gives us and what it does not, as of protocol 0.25: approvals are a real
 * request/response pair, so the one thing agents exists for — carrying an approval to a phone
 * — works. Sessions are create-only: there is no resume, so a revived session starts a fresh
 * context and says so rather than pretending continuity. Everything else (tool calls,
 * reasoning, plans) is optional for the agent, which is why HarnessCapabilities is declared
 * per harness instead of assumed here.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { Readable, Writable } from 'node:stream';
import { ClientSideConnection, ndJsonStream, type Agent, type Client } from '@agentclientprotocol/sdk';
import { deferred, truncateWithMarker, withTimeoutFallback } from 'ranuts/utils';
import type { HarnessCapabilities, PlanEntry, SessionEvent } from '@alixex/agents-protocol';

/** Auto-deny an approval nobody answers, matching the built-in host. */
const PERMISSION_TIMEOUT_MS = 30 * 60_000;

/**
 * Flush streamed text after this much has accumulated, or when the turn ends.
 *
 * ACP streams assistant text in small chunks and every event this device emits becomes a
 * stored row in the relay's Durable Object. Forwarding chunk-for-chunk would turn one reply
 * into hundreds of row writes — the scarcest thing a DO spends — for a phone that cannot
 * show the difference. Buffering also keeps ordering honest: the buffer flushes before a
 * tool row, so text never appears after the call it preceded.
 */
const TEXT_FLUSH_CHARS = 400;

/** ACP protocol version this client implements. */
const PROTOCOL_VERSION = 1;

/**
 * Reap a harness subprocess after this long without a turn.
 *
 * Every ACP session owns a process, and a device that ran twenty tasks would otherwise hold
 * twenty of them for as long as it is on. Reaping costs exactly what a restart costs — this
 * protocol cannot resume a session anyway — and the next message says so before it replies,
 * so the loss is stated rather than discovered.
 */
const IDLE_REAP_MS = 30 * 60_000;

/**
 * One harness the device can launch, as written in ~/.config/agents/config.json.
 *
 * Command, arguments, environment and every credential inside them stay on the device: the
 * wire carries the config key and the label, nothing else — the boundary provider profiles
 * already keep.
 */
export interface AcpHarness {
  /** Shown in the picker; falls back to the config key. */
  label?: string;
  command: string;
  args?: string[];
  /** Merged over `process.env`, never replacing it — a bare env would strip PATH and HOME. */
  env?: Record<string, string>;
  /**
   * What this harness actually reports.
   *
   * Conservative by default: claiming a capability the agent does not have produces an empty
   * panel, which a reader interprets as a stuck agent. Raise a flag once you have seen that
   * harness send the thing.
   */
  capabilities?: Partial<HarnessCapabilities>;
}

/** The conservative baseline: every ACP agent answers approvals; nothing else is promised. */
export const DEFAULT_ACP_CAPABILITIES: HarnessCapabilities = {
  resume: false,
  approvals: true,
  toolActivity: false,
  usage: false,
  thinking: false,
  plan: false,
};

export function acpCapabilities(harness: AcpHarness): HarnessCapabilities {
  return { ...DEFAULT_ACP_CAPABILITIES, ...harness.capabilities };
}

export interface AcpSessionHostOptions {
  sessionId: string;
  cwd: string;
  harness: AcpHarness;
  emit: (event: SessionEvent) => void;
  /** True when this session existed before a CLI restart, so the reader is told it restarts fresh. */
  revived?: boolean;
}

export class AcpSessionHost {
  readonly sessionId: string;
  readonly cwd: string;
  private readonly harness: AcpHarness;
  private readonly emit: (event: SessionEvent) => void;
  /** Announce a fresh context before the next reply: set when revived, and again after a reap. */
  private freshContextNotice: boolean;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  private child: ChildProcessWithoutNullStreams | null = null;
  private agent: Agent | null = null;
  private acpSessionId: string | null = null;
  private starting: Promise<Agent> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private epoch = 0;
  private disposed = false;

  private readonly pendingPerms = new Map<string, (optionId: string | null) => void>();
  /** Buffered assistant text and reasoning; see TEXT_FLUSH_CHARS. */
  private textBuffer = '';
  private thinkingBuffer = '';
  /** tool_call id → the name we already announced, so an update can pair its result. */
  private readonly toolNames = new Map<string, string>();
  /** Last lines the harness wrote to stderr; the only place a launch failure explains itself. */
  private stderrTail: string[] = [];
  /** True while a turn owns the error path, so an exit does not report the same failure twice. */
  private turnActive = false;

  constructor(opts: AcpSessionHostOptions) {
    this.sessionId = opts.sessionId;
    this.cwd = opts.cwd;
    this.harness = opts.harness;
    this.emit = opts.emit;
    this.freshContextNotice = opts.revived ?? false;
  }

  enqueue(prompt: string): void {
    const epoch = this.epoch;
    this.chain = this.chain.then(() => this.runTurn(prompt, epoch)).catch(() => {});
  }

  decide(requestId: string, allow: boolean): void {
    const resolve = this.pendingPerms.get(requestId);
    if (!resolve) return;
    this.pendingPerms.delete(requestId);
    resolve(allow ? 'allow' : null);
  }

  /** Cancel the running turn. ACP cancellation is per session and settles the prompt as cancelled. */
  async stop(): Promise<void> {
    this.epoch++;
    for (const [id, resolve] of this.pendingPerms) {
      this.pendingPerms.delete(id);
      resolve(null);
    }
    // Wait out an in-flight launch before cancelling. A stop lands most often in exactly
    // that window — the harness is slow to boot, which is why someone reached for stop — and
    // giving up here would leave the turn running with nothing left to cancel it.
    const agent = this.agent ?? (this.starting ? await this.starting.catch(() => null) : null);
    if (agent && this.acpSessionId) {
      try {
        await agent.cancel({ sessionId: this.acpSessionId });
      } catch {
        /* the turn had already settled, or the child is gone */
      }
    }
    this.flush();
    this.emit({ kind: 'status', status: 'interrupted', ts: Date.now() });
  }

  /** Reap the subprocess. A harness session owns a process; nothing else will collect it. */
  async dispose(): Promise<void> {
    this.disposed = true;
    this.clearIdleTimer();
    await this.reap();
  }

  // ── Transport ────────────────────────────────────────────────────────────
  private async connect(): Promise<Agent> {
    if (this.agent) return this.agent;
    if (this.starting) return this.starting;

    this.starting = (async () => {
      const child = spawn(this.harness.command, this.harness.args ?? [], {
        cwd: this.cwd,
        env: { ...process.env, ...this.harness.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      this.child = child;

      // The harness owns stdout for protocol frames, so its diagnostics arrive on stderr.
      // Surfacing them beats a silent exit: a missing binary or a bad cordis.yml shows up
      // here as the actual reason instead of "the agent never answered".
      this.stderrTail = [];
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (line: string) => {
        this.stderrTail.push(line);
        if (this.stderrTail.length > 20) this.stderrTail.shift();
      });
      child.once('exit', (code) => {
        this.agent = null;
        this.starting = null;
        this.acpSessionId = null;
        // A turn in flight reports this itself, with the failure the caller actually saw.
        // Reporting here too would put two different explanations of one death in the feed.
        if (this.disposed || this.turnActive) return;
        this.flush();
        this.emit({
          kind: 'status',
          status: 'error',
          detail: this.withStderr(`${this.harness.command} exited (${code ?? 'signal'})`),
          ts: Date.now(),
        });
      });

      const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>);
      const connection = new ClientSideConnection(() => this.client(), stream);

      await connection.initialize({
        protocolVersion: PROTOCOL_VERSION,
        // We advertise nothing: the harness runs on this machine with this machine's own
        // filesystem access, so proxying file reads back through the client would add a
        // second, weaker path to the same disk.
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
      });
      const session = await connection.newSession({ cwd: this.cwd, mcpServers: [] });
      this.acpSessionId = session.sessionId;
      this.agent = connection;
      if (this.freshContextNotice) {
        this.freshContextNotice = false;
        this.emit({
          kind: 'status',
          status: 'running',
          detail:
            'This harness cannot resume a session, so the device started a fresh one. Earlier messages above are history, not context.',
          ts: Date.now(),
        });
      }
      return connection;
    })();

    try {
      return await this.starting;
    } catch (e) {
      this.starting = null;
      // The transport reports its own death as "connection closed", which names the symptom
      // and hides the cause. What the harness printed on the way out — a missing binary, a
      // bad config, a failed auth — is the only thing that tells anyone what to fix.
      throw new Error(this.withStderr(e instanceof Error ? e.message : String(e)));
    }
  }

  /** Append what the harness said on stderr, when it said anything. */
  private withStderr(message: string): string {
    const tail = this.stderrTail.join('').trim();
    return tail ? `${message}: ${tail.slice(-500)}` : message;
  }

  /** Handlers the agent calls back into. */
  private client(): Client {
    return {
      sessionUpdate: async (params) => {
        this.onUpdate(params.update);
      },
      requestPermission: async (params) => {
        // Flush first: the approval names a command, and the text leading up to it should
        // already be on screen when the phone buzzes.
        this.flush();
        const requestId = crypto.randomUUID();
        const options = params.options ?? [];
        const allowOption =
          options.find((o) => o.kind === 'allow_once') ?? options.find((o) => o.kind === 'allow_always') ?? options[0];
        const rejectOption =
          options.find((o) => o.kind === 'reject_once') ?? options.find((o) => o.kind === 'reject_always');

        this.emit({
          kind: 'permission',
          req: {
            requestId,
            tool: params.toolCall?.title ?? params.toolCall?.kind ?? 'tool',
            summary: describeToolCall(params.toolCall),
          },
          ts: Date.now(),
        });

        const pending = deferred<string | null>();
        this.pendingPerms.set(requestId, pending.resolve);
        const picked = await withTimeoutFallback(pending.promise, PERMISSION_TIMEOUT_MS, null, () =>
          this.pendingPerms.delete(requestId),
        );
        const allow = picked !== null;
        this.emit({ kind: 'decision', requestId, allow, ts: Date.now() });

        const chosen = allow ? allowOption : rejectOption;
        // No matching option is a real possibility: the option set is the agent's, and a
        // reject-less set means declining is expressed as cancelling the turn.
        return chosen
          ? { outcome: { outcome: 'selected', optionId: chosen.optionId } }
          : { outcome: { outcome: 'cancelled' } };
      },
    };
  }

  // ── Turn ─────────────────────────────────────────────────────────────────
  private async runTurn(prompt: string, epoch: number): Promise<void> {
    if (epoch !== this.epoch) {
      this.emit({ kind: 'status', status: 'interrupted', ts: Date.now() });
      return;
    }
    this.emit({ kind: 'status', status: 'running', ts: Date.now() });
    const started = Date.now();
    this.clearIdleTimer();
    this.turnActive = true;
    try {
      const agent = await this.connect();
      // Re-checked after the launch: a stop during boot cancels a session that had no
      // prompt in flight yet, so sending one now would run the work that was just stopped.
      if (epoch !== this.epoch) {
        this.emit({ kind: 'status', status: 'interrupted', ts: Date.now() });
        return;
      }
      const res = await agent.prompt({
        sessionId: this.acpSessionId!,
        prompt: [{ type: 'text', text: prompt }],
      });
      this.flush();
      const cancelled = res.stopReason === 'cancelled';
      this.emit({
        kind: 'result',
        ok: !cancelled,
        summary: cancelled ? 'Cancelled' : '',
        durationMs: Date.now() - started,
        ts: Date.now(),
      });
    } catch (e) {
      this.flush();
      if (epoch === this.epoch) {
        this.emit({
          kind: 'status',
          status: 'error',
          detail: e instanceof Error ? e.message : String(e),
          ts: Date.now(),
        });
      }
    } finally {
      this.turnActive = false;
      this.armIdleTimer();
    }
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    this.idleTimer = setTimeout(() => {
      // Not a user-visible event: the next message announces the fresh context, and a
      // status line about a process this reader never saw start would explain nothing.
      this.freshContextNotice = true;
      void this.reap();
    }, IDLE_REAP_MS);
    this.idleTimer.unref?.();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Drop the subprocess while keeping this host usable; the next turn reconnects. */
  private async reap(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.agent = null;
    this.starting = null;
    this.acpSessionId = null;
    if (!child || child.exitCode !== null) return;
    child.kill('SIGTERM');
    await withTimeoutFallback(
      new Promise<void>((resolve) => child.once('exit', () => resolve())),
      3000,
      undefined,
      () => child.kill('SIGKILL'),
    );
  }

  // ── Session updates ──────────────────────────────────────────────────────
  private onUpdate(update: Record<string, unknown>): void {
    const kind = update.sessionUpdate;
    switch (kind) {
      case 'agent_message_chunk': {
        this.textBuffer += contentText(update.content);
        if (this.textBuffer.length >= TEXT_FLUSH_CHARS) this.flushText();
        break;
      }
      case 'agent_thought_chunk': {
        this.thinkingBuffer += contentText(update.content);
        if (this.thinkingBuffer.length >= TEXT_FLUSH_CHARS) this.flushThinking();
        break;
      }
      case 'tool_call': {
        this.flush();
        const id = String(update.toolCallId ?? '');
        const title = String(update.title ?? update.kind ?? 'tool');
        this.toolNames.set(id, title);
        this.emit({ kind: 'tool', tool: title, summary: describeToolCall(update), id, ts: Date.now() });
        break;
      }
      case 'tool_call_update': {
        const status = update.status;
        // Only terminal states carry a result; in-progress updates would be noise on a phone.
        if (status !== 'completed' && status !== 'failed') break;
        const id = String(update.toolCallId ?? '');
        this.emit({
          kind: 'toolResult',
          id,
          ok: status === 'completed',
          output: toolOutput(update.content),
          ts: Date.now(),
        });
        break;
      }
      case 'plan':
      case 'plan_update': {
        const entries = planEntries(update.entries);
        if (entries.length) this.emit({ kind: 'plan', entries, ts: Date.now() });
        break;
      }
      default:
        // Every other update kind (modes, commands, session info, usage) is either not
        // rendered on a phone or not carried by this protocol version in a shape worth
        // guessing at. Ignoring it is the documented default, not an oversight.
        break;
    }
  }

  private flush(): void {
    this.flushThinking();
    this.flushText();
  }

  private flushText(): void {
    const text = this.textBuffer;
    this.textBuffer = '';
    if (text.trim()) this.emit({ kind: 'text', text, ts: Date.now() });
  }

  private flushThinking(): void {
    const text = this.thinkingBuffer;
    this.thinkingBuffer = '';
    if (text.trim()) this.emit({ kind: 'thinking', text, ts: Date.now() });
  }
}

/** ACP content blocks are a union; only text survives the trip to a phone. */
function contentText(content: unknown): string {
  if (!content || typeof content !== 'object') return '';
  const block = content as { type?: string; text?: string };
  return block.type === 'text' ? (block.text ?? '') : '';
}

const TOOL_OUTPUT_CAP = 4000;

function toolOutput(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const text = content
    .map((entry) => {
      const item = entry as { type?: string; content?: unknown; text?: string };
      if (item.type === 'content') return contentText(item.content);
      if (typeof item.text === 'string') return item.text;
      return '';
    })
    .filter(Boolean)
    .join('\n');
  return truncateWithMarker(text, TOOL_OUTPUT_CAP, '\n…[output truncated]');
}

/** One line describing a tool call, for the approval card and the tool row. */
function describeToolCall(call: unknown): string {
  if (!call || typeof call !== 'object') return '';
  const c = call as { title?: string; rawInput?: Record<string, unknown>; locations?: { path?: string }[] };
  const input = c.rawInput ?? {};
  if (typeof input.command === 'string') return input.command;
  if (typeof input.file_path === 'string') return input.file_path;
  const location = c.locations?.[0]?.path;
  if (location) return location;
  if (c.title) return c.title;
  const json = JSON.stringify(input);
  return json.length > 200 ? json.slice(0, 200) + '…' : json;
}

/** ACP plan entries carry `content`; the protocol here calls it a title. Unknown states park as pending. */
function planEntries(entries: unknown): PlanEntry[] {
  if (!Array.isArray(entries)) return [];
  return entries.map((entry) => {
    const e = entry as { content?: string; title?: string; status?: string };
    const status = e.status === 'in_progress' || e.status === 'completed' ? e.status : 'pending';
    return { title: String(e.content ?? e.title ?? ''), status };
  });
}
