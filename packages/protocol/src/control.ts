/**
 * agents control-plane protocol (v2 — the Cloudflare stack).
 *
 * Topology:
 *   browser  <--WSS-->  relay (CF Worker + Durable Object)  <--WSS(outbound)-->  device CLI
 *
 * How this differs from the pty protocol in index.ts (v1): that one carries a
 * terminal byte stream, this one carries **structured sessions** — message
 * stream, permission prompts, task dispatch and the dev-server HTTP tunnel.
 * Consumed only from TypeScript (Worker + CLI + web); there is no Rust mirror.
 */

export const CONTROL_VERSION = 1;

export type SessionStatus = 'running' | 'waiting' | 'done' | 'error' | 'interrupted';

/** A tool call waiting on a human: the CLI's canUseTool callback is parked until this is answered. */
export interface PermissionRequest {
  requestId: string;
  tool: string;
  /** Human-readable one-liner: the command for Bash, the path for file tools, truncated JSON otherwise. */
  summary: string;
}

/**
 * A fleet / product decision card: options plus a recommendation, not a binary tool allow.
 *
 * Distinct from {@link PermissionRequest} on purpose. `kind: 'decision'` on the wire already
 * means "a permission was answered"; choice cards are the noop-style business question the
 * composer stands in for (merge? publish? which of these tasks?). See
 * notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md.
 */
export interface ChoiceRequest {
  choiceId: string;
  /** Short question shown as the card headline (under ~30 characters ideally). */
  question: string;
  /** Options such as `A: merge now — ships without the fix`. */
  options: string[];
  /** Which option the agent recommends (letter, number, or free text). */
  recommendation?: string;
  /** Longer stakes / context the owner reads before choosing. */
  summary?: string;
}

/**
 * Which agent produced a session or a usage figure.
 *
 * `claude` is the built-in host (the Claude Agent SDK, in-process). `acp` is any harness
 * the device drives over the Agent Client Protocol as a subprocess — DeepSeek Harness is
 * the first one configured, but nothing here names it: the device owns the launch command,
 * and the wire carries only a harness name.
 *
 * Token accounting, transcripts and the stats screen are all keyed by this already.
 */
export type AgentKind = 'claude' | 'acp';

/**
 * What a harness actually reports, so the browser can degrade knowingly instead of
 * rendering an empty panel and letting the reader conclude the agent is stuck.
 *
 * Every flag is a statement about the harness, not about a session: two sessions on the
 * same harness always answer the same. ACP agents differ widely — the protocol carries
 * thoughts, plans, tool calls and usage, and each agent chooses how much of that it sends.
 */
export interface HarnessCapabilities {
  /** A session survives a CLI restart. False means reviving one starts a fresh context. */
  resume: boolean;
  /** Tool calls and their results reach the feed. */
  toolActivity: boolean;
  /** Token usage is reported, so the stats strip and the token screen have data. */
  usage: boolean;
  /** Approvals are routed to the browser. False means the harness decides on its own. */
  approvals: boolean;
  /** Reasoning is streamed, so the thinking row has something to show. */
  thinking: boolean;
  /** A task plan is reported, so the plan strip has something to show. */
  plan: boolean;
}

/**
 * One harness the device can dispatch to.
 *
 * `name` is what a task carries. The built-in host is always advertised as `claude`;
 * every other entry is a key in the device's own config, whose launch command, environment
 * and credentials never leave the machine — the same boundary provider profiles keep.
 */
export interface HarnessSummary {
  name: string;
  label: string;
  kind: AgentKind;
  capabilities: HarnessCapabilities;
}

/** One item of a task plan: an agent's own todo list, as it currently stands. */
export interface PlanEntry {
  title: string;
  status: 'pending' | 'in_progress' | 'completed';
}

/**
 * A named provider/model preset the device offers when dispatching.
 *
 * Only the name and the label travel: the preset itself — base URL, API key, model —
 * is resolved on the device from its own config and never leaves it. The browser is
 * not a trust boundary, and a provider key has no business being in a relay's storage
 * or in a page's memory.
 *
 * Absent from a task means "whatever this machine is already set up to use", which for
 * most people is their Claude subscription. Nothing is written into the SDK call in that
 * case — see the CLI's SessionHost.
 */
export interface AgentProfileSummary {
  /** Key in the device's config; the only thing a task carries. */
  name: string;
  /** Human-readable, shown in the picker. Falls back to the name. */
  label: string;
  /** Optional model names the phone may pick for this profile (Claude host only). */
  models?: string[];
}

/**
 * Token accounting for one turn, per model.
 *
 * Cache reads and cache writes are kept apart on purpose: they are priced very
 * differently, and on a long session the cache-read column is usually the one
 * that explains the bill.
 */
export interface UsageRecord {
  agent: AgentKind;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** Absent when the source is a transcript on disk, which records tokens but not price. */
  costUsd?: number;
}

/**
 * One event inside a session. Both the unit of live fan-out and the unit of
 * storage (the relay appends them by seq so a page can replay the whole thing).
 */
export type SessionEvent =
  | { kind: 'user'; text: string; ts: number }
  | { kind: 'text'; text: string; ts: number }
  /**
   * Reasoning, streamed in whatever pieces the harness emits.
   *
   * Kept apart from `text` because it is displayed apart: a collapsed row that follows the
   * latest line while it runs. Merging the two would put a chain of thought in the reply.
   */
  | { kind: 'thinking'; text: string; ts: number }
  /**
   * The agent's current plan, in full — each one replaces the last.
   *
   * A snapshot rather than a delta on purpose: both sources (Claude's TodoWrite tool and
   * ACP's `plan` update) already send the whole list, and a viewer that joins mid-session
   * or replays a trimmed history still lands on the right state.
   */
  | { kind: 'plan'; entries: PlanEntry[]; ts: number }
  // id is the SDK's tool_use_id, used to pair a result back to its call
  | { kind: 'tool'; tool: string; summary: string; ts: number; id?: string }
  // Tool output, already truncated on the device (see the CLI's TOOL_RESULT_CAP)
  | { kind: 'toolResult'; id?: string; ok: boolean; output: string; ts: number }
  | { kind: 'permission'; req: PermissionRequest; ts: number }
  /** Permission was answered (allow/deny). Not a fleet choice card — see `choice` / `choiceAnswer`. */
  | { kind: 'decision'; requestId: string; allow: boolean; ts: number }
  | { kind: 'choice'; req: ChoiceRequest; ts: number }
  | { kind: 'choiceAnswer'; choiceId: string; answer: string; ignored?: boolean; ts: number }
  | { kind: 'status'; status: SessionStatus; detail?: string; ts: number }
  // Token spend for the turn that just ended, one entry per model it touched
  | { kind: 'usage'; usage: UsageRecord[]; ts: number }
  | { kind: 'result'; ok: boolean; summary: string; costUsd?: number; durationMs?: number; ts: number }
  /** Optional end-to-end encrypted event envelope (AES-256-GCM); relay stores ciphertext only. */
  | { kind: 'e2e'; v: 1; iv: string; ct: string; ts: number };

export interface SessionSummary {
  sessionId: string;
  deviceId: string;
  cwd: string;
  /** Truncated first prompt, for the list view. */
  title: string;
  status: SessionStatus;
  updatedAt: number;
  /** Non-null means the session is parked on this tool approval. */
  pending: PermissionRequest | null;
  /**
   * Non-null means the session is parked on a fleet choice card.
   *
   * Absent on devices/relays older than this field. Mutual with {@link pending} in practice:
   * opening one clears the other on the device, but clients still treat permission as higher
   * priority if both somehow appear.
   */
  pendingChoice?: ChoiceRequest | null;
  /** Profile the task was dispatched with; absent = the machine's own default. */
  profile?: string;
  /** Harness the task was dispatched to; absent = the built-in `claude` host. */
  harness?: string;
}

export interface DeviceSummary {
  id: string;
  name: string;
  online: boolean;
  /** Directories the device chose to advertise; offered as a dropdown when dispatching. */
  projects: string[];
  /** Provider/model presets the device offers. Empty — the default — means the picker is hidden. */
  profiles: AgentProfileSummary[];
  /**
   * Harnesses the device can dispatch to, built-in host first.
   *
   * Absent from a device older than this field; the browser then assumes the built-in host
   * alone, which is exactly what such a device does.
   */
  harnesses?: HarnessSummary[];
  sessions: SessionSummary[];
}

// ── Device queries: logs and token stats ────────────────────────────────────
/**
 * These read what is already on the device rather than what the relay kept.
 *
 * The relay's copy of a session is deliberately lossy — it trims to a per-session
 * event cap and truncates long tool output, because a Durable Object has to stay
 * inside a 1 MiB frame. The agent's own transcripts under `~/.claude/projects`
 * are complete, are the same files the `claude` CLI and the VS Code extension
 * write, and cost nothing to keep. So exports and token accounting are sourced
 * from the device, and the relay only forwards.
 */
export interface TranscriptEntry {
  /** The agent's session id, which is also the transcript's file name. */
  id: string;
  agent: AgentKind;
  /** Working directory the session ran in, read from the transcript itself. */
  cwd: string;
  /** Opaque handle for `log.read`; never build one on the browser side. */
  path: string;
  bytes: number;
  modifiedAt: number;
  /** First user prompt, truncated — enough to recognise the session in a list. */
  title: string;
  /** True when this session was started through agents rather than locally. */
  viaAgents: boolean;
}

/** One row of the token report: a day × model bucket. */
export interface UsageRow {
  /** Local-time `YYYY-MM-DD` on the device. */
  day: string;
  agent: AgentKind;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  /** Distinct sessions that contributed to this bucket. */
  sessions: number;
}

/**
 * Optional `token` on log / usage queries is the magpie-style history consent
 * key minted by `agents history-grant` on the device. Fleet list/read/write stay
 * ungated — different sensitivity. See notes/implemented/feature/2026-11-28-history-consent-judge-sdk.md.
 */
export type DeviceRequest =
  | { k: 'log.index'; limit?: number; token?: string }
  // Transcripts run to megabytes, so they come back in byte ranges
  | { k: 'log.read'; path: string; cursor?: number; token?: string }
  | { k: 'usage.stats'; sinceDays?: number; token?: string }
  /** List text files under a fleet subdirectory (`memory`, `channels`, …). */
  | { k: 'fleet.list'; dir: string }
  /** Read one fleet file (path relative to ~/.config/agents/fleet). */
  | { k: 'fleet.read'; path: string }
  /** Write one fleet file (same path rules as read). */
  | { k: 'fleet.write'; path: string; content: string }
  /** List files inside an allowed workspace directory (for desktop sidebar & `@` completion). */
  | { k: 'fs.list'; root: string; rel?: string }
  /** Read a text file inside an allowed workspace or spill directory (truncated to a safe cap). */
  | { k: 'fs.read'; path: string; maxBytes?: number }
  /** Inspect an isolated `pharos/*` git worktree (branch, ahead commits, dirty count). */
  | { k: 'worktree.info'; cwd: string }
  /** Push branch & open a GitHub PR from an isolated `pharos/*` worktree via `gh`. */
  | { k: 'worktree.pr'; cwd: string; title?: string; body?: string }
  /** Merge an isolated `pharos/*` worktree branch back into its base branch. */
  | { k: 'worktree.merge'; cwd: string }
  /** Run project verification/tests inside an isolated `pharos/*` worktree. */
  | { k: 'worktree.verify'; cwd: string; command?: string }
  /** Remove an isolated `pharos/*` worktree and delete its branch. */
  | { k: 'worktree.clean'; cwd: string }
  /** List existing local terminal panes (`herdr` / `tmux`) on the device. */
  | { k: 'term.list' }
  /** Capture recent scrollback lines from a local terminal pane. */
  | { k: 'term.capture'; backend: 'herdr' | 'tmux'; target: string; lines?: number }
  /** Send input text (and optional Enter) to a local terminal pane. */
  | { k: 'term.send'; backend: 'herdr' | 'tmux'; target: string; text: string; enter?: boolean }
  /** Capture a compressed on-demand screenshot of the device's display (never persisted on relay). */
  | { k: 'screen.capture'; maxWidth?: number }
  /** List recurring scheduled tasks configured on this device. */
  | { k: 'schedule.list' }
  /** Create or update a recurring scheduled task (`0 9 * * 1-5` or `every 30m`). */
  | { k: 'schedule.save'; task: ScheduledTask }
  /** Delete a recurring scheduled task by id. */
  | { k: 'schedule.delete'; id: string }
  /** Trigger a scheduled task immediately without waiting for its next tick. */
  | { k: 'schedule.runNow'; id: string };

export type FleetListEntry = { path: string; bytes: number; updatedAt: number };

export type FsEntry = { name: string; path: string; isDir: boolean; bytes: number };

export interface WorktreeInfo {
  isWorktree: boolean;
  path: string;
  branch: string;
  baseBranch: string;
  repoRoot: string;
  ahead: number;
  dirtyFiles: number;
}

export interface LocalTerminalPane {
  backend: 'herdr' | 'tmux';
  target: string;
  title: string;
  cwd: string;
  command: string;
}

export interface ScheduledTask {
  id: string;
  name: string;
  /** Standard 5-field cron (`0 9 * * 1-5`) or interval shorthand (`every 30m`, `every 2h`). */
  schedule: string;
  prompt: string;
  cwd: string;
  harness: string;
  profile?: string;
  worktree?: boolean;
  enabled: boolean;
  lastRunAt?: number;
}

export type DeviceResponse =
  | { k: 'log.index'; entries: TranscriptEntry[] }
  | { k: 'log.read'; chunk: string; nextCursor: number | null; totalBytes: number }
  // `truncated` means the scan hit its own budget, not that the data is wrong
  | { k: 'usage.stats'; rows: UsageRow[]; scannedSessions: number; truncated: boolean }
  | { k: 'fleet.list'; entries: FleetListEntry[] }
  | { k: 'fleet.read'; path: string; content: string }
  | { k: 'fleet.write'; path: string; bytes: number }
  | { k: 'fs.list'; root: string; rel: string; entries: FsEntry[] }
  | { k: 'fs.read'; path: string; content: string; truncated: boolean; bytes: number }
  | { k: 'worktree.info'; info: WorktreeInfo }
  | { k: 'worktree.pr'; url: string; branch: string }
  | { k: 'worktree.merge'; mergedInto: string; branch: string }
  | { k: 'worktree.verify'; ok: boolean; command: string; exitCode: number; output: string; durationMs: number }
  | { k: 'worktree.clean'; removed: boolean; branch: string }
  | { k: 'term.list'; panes: LocalTerminalPane[] }
  | { k: 'term.capture'; backend: 'herdr' | 'tmux'; target: string; output: string }
  | { k: 'term.send'; ok: boolean }
  | { k: 'screen.capture'; mime: string; dataB64: string; bytes: number }
  | { k: 'schedule.list'; tasks: ScheduledTask[] }
  | { k: 'schedule.save'; task: ScheduledTask }
  | { k: 'schedule.delete'; ok: boolean }
  | { k: 'schedule.runNow'; ok: boolean; sessionId?: string }
  | { k: 'error'; message: string };

// ── Device CLI → relay ──────────────────────────────────────────────────────
export type CliToRelay =
  // profiles is optional on the wire: a device older than the relay simply never sends it
  | {
      t: 'cli.hello';
      name: string;
      projects: string[];
      profiles?: AgentProfileSummary[];
      harnesses?: HarnessSummary[];
      v: number;
    }
  | { t: 'sess.event'; sessionId: string; cwd: string; event: SessionEvent }
  | { t: 'http.res'; reqId: string; status: number; headers: Record<string, string>; bodyB64: string }
  | { t: 'dev.res'; reqId: string; res: DeviceResponse }
  /** Claim / renew / release a fleet task lease on the Durable Object. */
  | { t: 'fleet.lease'; op: 'claim' | 'renew' | 'release'; taskId: string; ttlMs?: number }
  | { t: 'pong' };

// ── Relay → device CLI ──────────────────────────────────────────────────────
export type RelayToCli =
  | {
      t: 'task.new';
      sessionId: string;
      cwd: string;
      prompt: string;
      /**
       * Required agent on the device (`claude`, `codex`, …). No silent default —
       * omit and the device / relay refuse to start.
       */
      harness: string;
      profile?: string;
      /** Optional model override when the profile advertises `models`. */
      model?: string;
      /** One-sentence fleet goal — device wraps with dispatcher instructions. */
      goal?: boolean;
      /** Run this session inside an isolated git worktree + branch (`pharos/<shortId>`). */
      worktree?: boolean;
    }
  | { t: 'task.msg'; sessionId: string; prompt: string }
  | { t: 'task.stop'; sessionId: string }
  | { t: 'perm.decision'; sessionId: string; requestId: string; allow: boolean }
  | { t: 'choice.answer'; sessionId: string; choiceId: string; answer: string }
  | { t: 'choice.ignore'; sessionId: string; choiceId: string }
  | {
      t: 'http.req';
      reqId: string;
      port: number;
      method: string;
      path: string;
      headers: Record<string, string>;
      bodyB64?: string;
    }
  | { t: 'dev.req'; reqId: string; req: DeviceRequest }
  | {
      t: 'fleet.lease.res';
      taskId: string;
      ok: boolean;
      until?: number;
      holder?: string;
      reason?: string;
    }
  | { t: 'ping' };

// ── Browser → relay ─────────────────────────────────────────────────────────
export type WebToRelayCtl =
  // sessionId is minted by the browser (crypto.randomUUID) so it can open the
  // session view immediately, without waiting for a round trip
  // profile names one of the device's advertised presets; omitted = the machine's own default
  | {
      t: 'task.new';
      sessionId: string;
      deviceId: string;
      cwd: string;
      prompt: string;
      /**
       * Required agent on the device (`claude`, `codex`, …). No silent default —
       * omit and the relay refuses to forward.
       */
      harness: string;
      profile?: string;
      /** Optional model override when the profile advertises `models`. */
      model?: string;
      /** One-sentence fleet goal — device wraps with dispatcher instructions. */
      goal?: boolean;
      /** Run this session inside an isolated git worktree + branch (`pharos/<shortId>`). */
      worktree?: boolean;
    }
  | { t: 'task.msg'; deviceId: string; sessionId: string; prompt: string }
  | { t: 'task.stop'; deviceId: string; sessionId: string }
  | { t: 'perm.decision'; deviceId: string; sessionId: string; requestId: string; allow: boolean }
  | { t: 'choice.answer'; deviceId: string; sessionId: string; choiceId: string; answer: string }
  | { t: 'choice.ignore'; deviceId: string; sessionId: string; choiceId: string }
  | { t: 'sess.load'; sessionId: string }
  // reqId is minted by the browser so several queries can be in flight at once
  | { t: 'dev.req'; deviceId: string; reqId: string; req: DeviceRequest }
  | { t: 'ping' };

// ── Relay → browser ─────────────────────────────────────────────────────────
export type RelayToWebCtl =
  | { t: 'snapshot'; devices: DeviceSummary[] }
  /**
   * One session changed — sent instead of a whole snapshot on every status change.
   *
   * A snapshot re-reads every device and the newest 50 sessions; a status change already
   * knows which single session moved, so re-reading the rest is work the relay does purely
   * to tell the browser things it already has. Row reads are the scarcest thing a Durable
   * Object spends, and status changes are the most frequent trigger there is.
   *
   * Browsers merge by sessionId: replace when present, insert when not, so this doubles as
   * the "a session just appeared" signal. `snapshot` remains authoritative and still
   * arrives on connect and whenever a device goes on- or offline.
   */
  | { t: 'sess.update'; deviceId: string; session: SessionSummary }
  | { t: 'sess.event'; deviceId: string; sessionId: string; cwd: string; event: SessionEvent }
  // truncated = history was too long, only the tail was sent
  | { t: 'sess.history'; sessionId: string; events: SessionEvent[]; truncated?: boolean }
  | { t: 'dev.res'; reqId: string; res: DeviceResponse }
  | { t: 'error'; message: string }
  | { t: 'pong' };
