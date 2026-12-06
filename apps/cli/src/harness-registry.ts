/**
 * Pluggable agent harness registry for the Pharos device CLI.
 *
 * Centralizes built-in Claude SDK, auto-detected native Cursor CLI, and user-configured
 * ACP subprocesses behind one uniform Host factory so adding future native CLI adapters
 * (Codex, Gemini, …) never touches apps/cli/src/index.ts.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { HarnessSummary, SessionEvent } from '@alixex/agents-protocol';
import { SessionHost } from './session.ts';
import { AcpSessionHost, acpCapabilities, type AcpHarness } from './acp.ts';
import { CURSOR_HARNESS_NAME, createCursorHost, cursorHarnessSummary, findCursorBinary } from './cursor.ts';
import { resolveProfile } from './profiles.ts';
import type { Config } from './config.ts';
import { loadFleetConfig } from './fleet/home.ts';

export type Host = Pick<SessionHost, 'enqueue' | 'decide' | 'answerChoice' | 'ignoreChoice' | 'stop'> & {
  dispose?: () => Promise<void>;
};

export interface CreateHostParams {
  sessionId: string;
  cwdInput: string;
  config: Config;
  initialSdkSessionId?: string;
  profile?: string;
  harnessName?: string;
  revived?: boolean;
  model?: string;
  emit: (event: SessionEvent) => void;
  onClaudeEvent?: (event: SessionEvent) => void;
  onPersistSession: (sdkSessionId: string, cwd: string, harness: string | undefined) => void;
}

/** Expand a leading `~` to this device's home directory (`spawn()` does no shell expansion). */
export function expandHome(p: string, home = homedir()): string {
  if (p === '~') return home;
  if (p.startsWith('~/')) return join(home, p.slice(2));
  return p;
}

export class HarnessRegistry {
  private readonly cursorBin: string | null;

  constructor(opts?: { cursorBin?: string | null }) {
    this.cursorBin = opts?.cursorBin !== undefined ? opts.cursorBin : findCursorBinary();
  }

  /** Advertise every harness available on this machine (built-in + detected + configured ACP). */
  summaries(harnesses: Record<string, AcpHarness> | undefined): HarnessSummary[] {
    const configured = harnesses ?? {};
    return [
      {
        name: 'claude',
        label: 'Claude Code',
        kind: 'claude' as const,
        capabilities: { resume: true, approvals: true, toolActivity: true, usage: true, thinking: true, plan: true },
      },
      ...(configured[CURSOR_HARNESS_NAME] ? [] : cursorHarnessSummary(this.cursorBin)),
      ...Object.entries(configured).map(([name, h]) => ({
        name,
        label: h.label || name,
        kind: 'acp' as const,
        capabilities: acpCapabilities(h),
      })),
    ];
  }

  /** Resolve a harness name and construct its Host instance; throws on missing or unknown names. */
  createHost(params: CreateHostParams): Host {
    const { sessionId, config, initialSdkSessionId, profile, harnessName, revived = false, model, emit } = params;
    const cwd = expandHome(params.cwdInput);
    const name = harnessName?.trim();
    if (!name) {
      throw new Error('No agent selected. Pick a harness on the phone (Claude Code, Cursor, …) before dispatching.');
    }

    // 1. User-configured ACP harness takes priority when explicitly named in config.json.
    const configuredAcp = config.harnesses?.[name];
    if (configuredAcp) {
      return new AcpSessionHost({
        sessionId,
        cwd,
        harness: configuredAcp,
        revived,
        fleet: loadFleetConfig(),
        emit,
      });
    }

    // 2. Auto-detected native Cursor CLI (`cursor-agent`).
    if (name === CURSOR_HARNESS_NAME) {
      const cursor = createCursorHost(this.cursorBin, cwd, initialSdkSessionId, emit, (id) =>
        params.onPersistSession(id, cwd, CURSOR_HARNESS_NAME),
      );
      if (cursor) return cursor;
    }

    // 3. Built-in Claude Agent SDK host.
    if (name === 'claude') {
      return new SessionHost({
        sessionId,
        cwd,
        initialSdkSessionId,
        ...(profile ? resolveProfile(config.profiles, profile, model) : {}),
        fleet: loadFleetConfig(),
        emit: (event) => {
          params.onClaudeEvent?.(event);
          emit(event);
        },
        onSdkSession: (sdkSessionId) => params.onPersistSession(sdkSessionId, cwd, harnessName),
      });
    }

    const known = this.summaries(config.harnesses).map((h) => h.name);
    throw new Error(`Unknown harness "${name}" on this device. Known: ${known.join(', ')}`);
  }
}
