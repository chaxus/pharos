/**
 * SessionHost — hosts one agents session locally through the Claude Agent SDK.
 *
 * A agents session is a chain of SDK turns: the first is a `query`, the rest
 * resume the same sdkSessionId. Turns run one at a time; a task.msg that
 * arrives mid-turn simply queues up behind it.
 *
 * Permissions: the canUseTool callback parks, we emit a permission event, and
 * the turn stays parked until someone on the web decides.
 */
import { query } from '@anthropic-ai/claude-agent-sdk';
import { deferred, truncateWithMarker, withTimeoutFallback } from 'ranuts/utils';
import { choice, isGatedBash, isGuest, maybeAutoAnswer, type FleetConfig } from '@alixex/agents-fleet';
import type { ChoiceRequest, PlanEntry, SessionEvent, UsageRecord } from '@alixex/agents-protocol';
import { sdkFleetMcpServers } from './fleet/session-mcp.ts';

/** Minimal view of an SDK message — only the fields we read, so we don't pin a version's exported types. */
interface SdkContentBlock {
  type: string;
  text?: string;
  /** thinking blocks carry their prose here rather than in `text`. */
  thinking?: string;
  name?: string;
  input?: unknown;
  /** tool_use blocks carry `id`; tool_result blocks point back with tool_use_id. */
  id?: string;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

/** Per-model token accounting the SDK attaches to every result message. */
interface SdkModelUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  costUSD?: number;
}

interface SdkMessage {
  type: string;
  subtype?: string;
  session_id?: string;
  message?: { content?: SdkContentBlock[] };
  result?: string;
  total_cost_usd?: number;
  duration_ms?: number;
  /** Keyed by the raw model string; a single turn can touch more than one model. */
  modelUsage?: Record<string, SdkModelUsage>;
}

interface ActiveQuery {
  interrupt(): Promise<unknown>;
  [Symbol.asyncIterator](): AsyncIterator<SdkMessage>;
}

/** Auto-deny an approval nobody answers — you may glance at the phone and walk away. */
const PERMISSION_TIMEOUT_MS = 30 * 60_000;

export interface SessionHostOptions {
  sessionId: string;
  cwd: string;
  emit: (event: SessionEvent) => void;
  /** Set when reviving an old session, so the first turn resumes instead of starting fresh. */
  initialSdkSessionId?: string;
  /** Fired when the SDK session id appears or changes; the CLI persists it for cross-restart resume. */
  onSdkSession?: (sdkSessionId: string) => void;
  /**
   * Environment for this session's SDK subprocess, from a dispatched profile.
   *
   * Merged over `process.env`, never replacing it: the SDK's `env` option *replaces* the
   * whole environment when given, so passing only the provider variables would strip PATH
   * and HOME and leave the subprocess failing for reasons that look nothing like the cause.
   */
  env?: Record<string, string>;
  /** Model override for this session, from a dispatched profile. */
  model?: string;
  /**
   * Fleet config for graduated auto-answers on business choice cards.
   * Gate cards stay interactive; hard gates still go through canUseTool.
   */
  fleet?: FleetConfig;
}

export class SessionHost {
  readonly sessionId: string;
  readonly cwd: string;
  private readonly emit: (event: SessionEvent) => void;
  private readonly onSdkSession: ((sdkSessionId: string) => void) | undefined;
  private sdkSessionId: string | undefined;
  private active: ActiveQuery | null = null;
  private chain: Promise<void> = Promise.resolve();
  private readonly pendingPerms = new Map<string, (allow: boolean) => void>();
  /** Fleet / product choice cards parked until the phone answers or ignores them. */
  private readonly pendingChoices = new Map<string, (answer: string | null) => void>();
  /**
   * After the owner allows a gated irreversible action once, further gated Bash
   * calls in this host may proceed through the normal permission path until stop.
   * Additive only — never widens beyond what canUseTool already asks about.
   */
  private gateOverride = false;
  /** Only stop() advances this; it invalidates turns queued at the moment of the stop. */
  private epoch = 0;
  /** Extra query() options from a dispatched profile. Empty object when none was picked. */
  private readonly profileOptions: { env?: Record<string, string | undefined>; model?: string };
  private readonly fleet: FleetConfig;
  /**
   * Whether the SDK's cost figures mean anything for this session.
   *
   * They do not under a profile. The SDK prices a turn against Anthropic's table using the
   * model *name it asked for*, with no idea another provider answered — **measured** on
   * DeepSeek's Anthropic-compatible endpoint: one "PONG" reported $0.1466 against roughly
   * $0.013 actually billed, and filed the usage under `claude-opus-4-8` when
   * `deepseek-v4-pro` served it. Reporting that would be worse than reporting nothing:
   * a wrong number is trusted, a missing one is questioned.
   *
   * Token counts are still real, so those keep flowing — the same reasoning that already
   * keeps this project counting tokens rather than money (see CLAUDE.md).
   */
  private readonly costIsReal: boolean;

  constructor(opts: SessionHostOptions) {
    this.sessionId = opts.sessionId;
    this.cwd = opts.cwd;
    this.emit = opts.emit;
    this.onSdkSession = opts.onSdkSession;
    this.sdkSessionId = opts.initialSdkSessionId;
    // Built once, and empty unless a profile was named — see the note in runTurn.
    this.profileOptions = {
      ...(opts.env ? { env: { ...process.env, ...opts.env } } : {}),
      ...(opts.model ? { model: opts.model } : {}),
    };
    // A profile means some other provider may be answering, so the SDK's prices are guesses.
    this.costIsReal = !opts.env && !opts.model;
    this.fleet = opts.fleet ?? {};
  }

  /**
   * Queue a turn (first prompt or a follow-up). Serial, returns immediately.
   *
   * Capturing the current epoch is what makes back-to-back messages safe: only
   * stop() bumps the epoch, so queued turns are dropped exactly when a stop
   * happened in between.
   *
   * (First version bumped the counter here, which meant the second of two
   * quick messages cancelled the first — the unit test caught it. Sending a
   * message is not a reason to invalidate anything; stopping is.)
   */
  enqueue(prompt: string): void {
    const epoch = this.epoch;
    this.chain = this.chain.then(() => this.runTurn(prompt, epoch)).catch(() => {});
  }

  decide(requestId: string, allow: boolean): void {
    const resolve = this.pendingPerms.get(requestId);
    if (resolve) {
      this.pendingPerms.delete(requestId);
      resolve(allow);
    }
  }

  /** Owner picked an option on a choice card (`A`, `1,3`, free text, …). */
  answerChoice(choiceId: string, answer: string): void {
    const resolve = this.pendingChoices.get(choiceId);
    if (!resolve) return;
    this.pendingChoices.delete(choiceId);
    resolve(answer);
  }

  /** Owner skipped the card without choosing — not a rejection of the underlying work. */
  ignoreChoice(choiceId: string): void {
    const resolve = this.pendingChoices.get(choiceId);
    if (!resolve) return;
    this.pendingChoices.delete(choiceId);
    resolve(null);
  }

  /**
   * Park the turn on a choice card until the phone answers — or auto-apply a
   * business recommendation when fleet autonomy allows (noop: judge may decide
   * outside onboarding). Gate cards never auto-answer.
   */
  async askChoice(req: Omit<ChoiceRequest, 'choiceId'> & { choiceId?: string }): Promise<string | null> {
    const choiceId = req.choiceId ?? crypto.randomUUID();
    const full: ChoiceRequest = {
      choiceId,
      question: req.question,
      options: req.options,
      ...(req.recommendation ? { recommendation: req.recommendation } : {}),
      ...(req.summary ? { summary: req.summary } : {}),
    };
    this.emit({ kind: 'choice', req: full, ts: Date.now() });
    const auto = maybeAutoAnswer(this.fleet, full);
    if (auto !== null) {
      this.emit({ kind: 'choiceAnswer', choiceId, answer: auto, ts: Date.now() });
      return auto;
    }
    const pending = deferred<string | null>();
    this.pendingChoices.set(choiceId, pending.resolve);
    const answer = await withTimeoutFallback(pending.promise, PERMISSION_TIMEOUT_MS, null, () =>
      this.pendingChoices.delete(choiceId),
    );
    this.emit({
      kind: 'choiceAnswer',
      choiceId,
      answer: answer ?? 'ignore',
      ...(answer === null ? { ignored: true } : {}),
      ts: Date.now(),
    });
    return answer;
  }

  /** Interrupt the running turn and void whatever is queued; later messages are unaffected. */
  async stop(): Promise<void> {
    this.epoch++;
    this.gateOverride = false;
    // Settle parked approvals as denials, or the SDK turn hangs forever
    for (const [id, resolve] of this.pendingPerms) {
      this.pendingPerms.delete(id);
      resolve(false);
    }
    for (const [id, resolve] of this.pendingChoices) {
      this.pendingChoices.delete(id);
      resolve(null);
    }
    try {
      await this.active?.interrupt();
    } catch {
      /* already finished */
    }
    this.emit({ kind: 'status', status: 'interrupted', ts: Date.now() });
  }

  private async runTurn(prompt: string, epoch: number): Promise<void> {
    // Stopped while queued: drop it, and settle the status so the page stops spinning
    if (epoch !== this.epoch) {
      this.emit({ kind: 'status', status: 'interrupted', ts: Date.now() });
      return;
    }
    this.emit({ kind: 'status', status: 'running', ts: Date.now() });
    const started = Date.now();
    try {
      const q = query({
        prompt,
        options: {
          cwd: this.cwd,
          resume: this.sdkSessionId,
          // Match the `claude` CLI exactly. Omitting this does *not* give you the CLI's
          // prompt — measured, it is about 3.6k tokens smaller — and the difference
          // includes the guidance that makes the agent keep notes, follow project
          // conventions and use memory the way it does in a terminal. A session
          // dispatched from a phone should behave like one started on the machine.
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          // Spread last and empty by default, so a task dispatched without a profile produces
          // exactly the four options below and nothing else. `env` and `model` differ in kind
          // from the three named further down: those three are *configuration* the machine
          // already owns, and naming them means overriding the user; these two are *dispatch
          // parameters*, the remote equivalent of `ANTHROPIC_BASE_URL=… claude` or `/model` —
          // per-invocation choices a local session can already make. See CLAUDE.md.
          ...this.profileOptions,
          // Fleet brain MCP (list/read/write under fleet home). Machine-local tools only —
          // never permissionMode / allowedTools / settingSources. See session-mcp.ts.
          ...(() => {
            const mcp = sdkFleetMcpServers(this.fleet);
            return mcp ? { mcpServers: mcp } : {};
          })(),
          // Deliberately absent: permissionMode, allowedTools, settingSources.
          //
          // There is exactly one place permissions are configured, and it is this machine's
          // own claude configuration — the same files the CLI and the editor extension read.
          // The SDK already reads them, escalation included: measured on a machine set to
          // bypassPermissions, `canUseTool` below is never called. Naming any of these
          // options would mean agents deciding something the machine has already decided,
          // and every past attempt to "help" here ended up diverging from local behaviour.
          canUseTool: async (toolName: string, input: unknown) => {
            const summary = summarize(toolName, input);
            // Hard gates (noop list): mechanical, not model judgment. Still only via
            // canUseTool — never permissionMode / allowedTools / bypassPermissions.
            // Override unlocks APPROVABLE (+ REST) for this host; ALWAYS + extra stay denied.
            if (toolName === 'Bash') {
              const command = bashCommand(input);
              const gates = this.fleet.gates;
              if (command && isGatedBash(command, gates, this.gateOverride)) {
                // Still blocked under override ⇒ ALWAYS / extra — never unlockable.
                if (isGatedBash(command, gates, true)) {
                  return {
                    behavior: 'deny' as const,
                    message:
                      'Hard-blocked by agents fleet gates (repo delete / secrets / rm -rf / owner extra). A decision card cannot unlock these.',
                  };
                }
                const answer = await this.askChoice({
                  question: 'Allow this irreversible step?',
                  summary: command,
                  options: [
                    'A: Allow once — unlock approvable gates for this session',
                    'B: Deny — leave the gate closed',
                  ],
                  recommendation: 'B',
                });
                const picked = choice(answer ?? undefined);
                if (picked === 'A') {
                  // Guests never unlock APPROVABLE gates — only primary/worker may.
                  if (isGuest(this.fleet)) {
                    return {
                      behavior: 'deny' as const,
                      message: 'Guest host cannot unlock fleet gates; ask the primary device.',
                    };
                  }
                  this.gateOverride = true;
                  return { behavior: 'allow' as const, updatedInput: input as Record<string, unknown> };
                }
                return {
                  behavior: 'deny' as const,
                  message: 'Denied by the user on a gated action card in the agents web UI',
                };
              }
            }

            const requestId = crypto.randomUUID();
            this.emit({
              kind: 'permission',
              req: { requestId, tool: toolName, summary },
              ts: Date.now(),
            });
            // Time it out: without this the turn hangs forever, the board shows
            // "awaiting approval" indefinitely, and the SDK subprocess stays pinned.
            const pending = deferred<boolean>();
            this.pendingPerms.set(requestId, pending.resolve);
            const allow = await withTimeoutFallback(pending.promise, PERMISSION_TIMEOUT_MS, false, () =>
              this.pendingPerms.delete(requestId),
            );
            this.emit({ kind: 'decision', requestId, allow, ts: Date.now() });
            return allow
              ? { behavior: 'allow' as const, updatedInput: input as Record<string, unknown> }
              : { behavior: 'deny' as const, message: 'Denied by the user in the agents web UI' };
          },
        },
      }) as unknown as ActiveQuery;
      this.active = q;

      for await (const msg of q) {
        if (msg.type === 'system' && msg.subtype === 'init' && msg.session_id) {
          this.setSdkSession(msg.session_id);
        } else if (msg.type === 'assistant') {
          for (const block of msg.message?.content ?? []) {
            if (block.type === 'text' && block.text?.trim()) {
              this.emit({ kind: 'text', text: block.text, ts: Date.now() });
            } else if (block.type === 'thinking' && block.thinking?.trim()) {
              // Kept out of `text` on purpose: reasoning renders as its own collapsed row,
              // and folding it into the reply would put a chain of thought in the answer.
              this.emit({ kind: 'thinking', text: block.thinking, ts: Date.now() });
            } else if (block.type === 'tool_use' && block.name) {
              this.emit({
                kind: 'tool',
                tool: block.name,
                summary: summarize(block.name, block.input),
                id: block.id,
                ts: Date.now(),
              });
              // The agent's own todo list is the closest thing to a progress bar a long task
              // has. It arrives as an ordinary tool call, so the row stays (it happened) and
              // the plan snapshot rides alongside it (this is where the work stands now).
              const plan = todoPlan(block.name, block.input);
              if (plan) this.emit({ kind: 'plan', entries: plan, ts: Date.now() });
            }
          }
        } else if (msg.type === 'user') {
          // Tool results arrive as user messages (standard Anthropic tool_result blocks)
          for (const block of msg.message?.content ?? []) {
            if (block.type !== 'tool_result') continue;
            this.emit({
              kind: 'toolResult',
              id: block.tool_use_id,
              ok: !block.is_error,
              output: flattenToolOutput(block.content),
              ts: Date.now(),
            });
          }
        } else if (msg.type === 'result') {
          if (msg.session_id) this.setSdkSession(msg.session_id);
          // Emitted before the result so the feed shows spend alongside the turn that
          // caused it. A turn that touched several models produces one entry each.
          const usage = toUsageRecords(msg.modelUsage, this.costIsReal);
          if (usage.length) this.emit({ kind: 'usage', usage, ts: Date.now() });
          this.emit({
            kind: 'result',
            ok: msg.subtype === 'success',
            summary: (msg.result ?? '').slice(0, 2000),
            // Dropped under a profile: see costIsReal.
            ...(this.costIsReal && msg.total_cost_usd !== undefined ? { costUsd: msg.total_cost_usd } : {}),
            durationMs: msg.duration_ms ?? Date.now() - started,
            ts: Date.now(),
          });
        }
      }
    } catch (e) {
      // A stop-induced throw is expected; don't surface it as an error
      if (epoch === this.epoch) {
        this.emit({
          kind: 'status',
          status: 'error',
          detail: e instanceof Error ? e.message : String(e),
          ts: Date.now(),
        });
      }
    } finally {
      this.active = null;
    }
  }

  private setSdkSession(id: string): void {
    if (this.sdkSessionId !== id) {
      this.sdkSessionId = id;
      this.onSdkSession?.(id);
    }
  }
}

/**
 * Flatten the SDK's per-model usage into the protocol's agent-neutral shape.
 *
 * `withCost` is false under a provider profile: token counts survive a third-party
 * endpoint intact, prices do not. The model key is left as the SDK reported it — it is
 * the name that was *requested*, which under a profile is not the model that answered,
 * but inventing a better one here would be a guess of our own.
 */
function toUsageRecords(modelUsage: Record<string, SdkModelUsage> | undefined, withCost: boolean): UsageRecord[] {
  if (!modelUsage) return [];
  return Object.entries(modelUsage).map(([model, u]) => ({
    agent: 'claude' as const,
    model,
    inputTokens: u.inputTokens ?? 0,
    outputTokens: u.outputTokens ?? 0,
    cacheReadTokens: u.cacheReadInputTokens ?? 0,
    cacheCreationTokens: u.cacheCreationInputTokens ?? 0,
    ...(withCost && u.costUSD !== undefined ? { costUsd: u.costUSD } : {}),
  }));
}

/**
 * Read a TodoWrite call as a plan snapshot, or null when it is any other tool.
 *
 * Unknown statuses park as `pending` rather than being dropped: a plan missing one row reads
 * as an agent that forgot the task, which is a worse lie than one shown as not started.
 */
function todoPlan(tool: string, input: unknown): PlanEntry[] | null {
  if (tool !== 'TodoWrite') return null;
  const todos = (input as { todos?: unknown })?.todos;
  if (!Array.isArray(todos)) return null;
  return todos.map((entry) => {
    const todo = entry as { content?: string; status?: string };
    const status = todo.status === 'in_progress' || todo.status === 'completed' ? todo.status : 'pending';
    return { title: String(todo.content ?? ''), status };
  });
}

/**
 * Cap tool output before it leaves the device: reading a large file or running
 * a full test suite can produce hundreds of thousands of characters, which no
 * phone will show and the relay's history budget cannot carry anyway.
 */
const TOOL_RESULT_CAP = 4000;

/** tool_result content is either a string or an array of blocks; flatten both to text. */
function flattenToolOutput(content: unknown): string {
  let text: string;
  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    text = content
      .map((b) => {
        const blk = b as { type?: string; text?: string };
        return blk.type === 'text' ? (blk.text ?? '') : `[${blk.type ?? 'block'}]`;
      })
      .join('\n');
  } else {
    text = content == null ? '' : JSON.stringify(content);
  }
  return truncateWithMarker(text, TOOL_RESULT_CAP, '\n…[output truncated]');
}

/** One-line summary of a tool call, shown on both the approval card and the tool row. */
function summarize(tool: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  if (typeof i.command === 'string') return i.command;
  if (typeof i.file_path === 'string') return String(i.file_path);
  if (typeof i.pattern === 'string') return String(i.pattern);
  if (typeof i.url === 'string') return String(i.url);
  const s = JSON.stringify(i);
  return s.length > 200 ? s.slice(0, 200) + '…' : s;
}

/** Bash tool payload's command string, or null when the shape is unexpected. */
function bashCommand(input: unknown): string | null {
  const command = (input as { command?: unknown } | null)?.command;
  return typeof command === 'string' ? command : null;
}
