/**
 * Read the device's own Claude Code permission settings, so a remote session
 * behaves the way running `claude` there would.
 *
 * Why this exists: the Agent SDK does load settings files, but an *escalating*
 * `permissions.defaultMode` (bypassPermissions / auto / acceptEdits) is filtered
 * out for safety, and `bypassPermissions` additionally requires an explicit
 * `allowDangerouslySkipPermissions: true`. Without this module the symptom is
 * "the machine is set to never prompt, yet remote keeps asking".
 *
 * Trust order, matching the Claude Code CLI:
 *   local (.claude/settings.local.json) > project (.claude/settings.json) > user (~/.claude/settings.json)
 * with one twist: the **project layer may tighten but never escalate**. That
 * file is committed to a repo, and cloning a repo must not grant unattended
 * execution on your machine.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk';

const ESCALATING: ReadonlySet<string> = new Set(['bypassPermissions', 'acceptEdits', 'auto']);
const VALID: ReadonlySet<string> = new Set(['default', 'acceptEdits', 'bypassPermissions', 'plan', 'dontAsk']);

interface SettingsFile {
  permissions?: { defaultMode?: string };
}

function readMode(path: string): string | undefined {
  try {
    const j = JSON.parse(readFileSync(path, 'utf8')) as SettingsFile;
    return j.permissions?.defaultMode;
  } catch {
    return undefined; // missing or malformed: treat as unset
  }
}

export interface ResolvedPermission {
  mode: PermissionMode;
  /** Required alongside bypassPermissions, else the SDK quietly falls back to default. */
  allowDangerouslySkipPermissions: boolean;
  /** Where the mode came from; printed at session start so it is auditable. */
  source: 'agents-config' | 'local' | 'project' | 'user' | 'default';
}

/**
 * Decide the permission mode for one session.
 * @param override explicit `permissionMode` from ~/.config/agents/config.json — wins over everything
 * @param cwd the session's project directory, used to locate .claude/settings*.json
 */
export function resolvePermissionMode(override: string | undefined, cwd: string): ResolvedPermission {
  const pick = (mode: string, source: ResolvedPermission['source']): ResolvedPermission => ({
    mode: mode as PermissionMode,
    allowDangerouslySkipPermissions: mode === 'bypassPermissions',
    source,
  });

  if (override && VALID.has(override)) return pick(override, 'agents-config');

  // local: a personal, un-committed override — escalation is trustworthy here
  const local = readMode(join(cwd, '.claude', 'settings.local.json'));
  if (local && VALID.has(local)) return pick(local, 'local');

  // project: committed to the repo, so tightening is honoured but escalation is not
  const project = readMode(join(cwd, '.claude', 'settings.json'));
  if (project && VALID.has(project) && !ESCALATING.has(project)) return pick(project, 'project');

  const user = readMode(join(homedir(), '.claude', 'settings.json'));
  if (user && VALID.has(user)) return pick(user, 'user');

  return pick('default', 'default');
}
