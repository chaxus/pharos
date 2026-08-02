/**
 * 读设备本机的 Claude Code 权限配置,让远程会话和你在本机敲 `claude` 时行为一致。
 *
 * 为什么需要这段:Agent SDK 虽然会加载 settings 文件,但 `permissions.defaultMode`
 * 若是**提权**模式(bypassPermissions/auto/acceptEdits),SDK 出于安全会拒绝直接采纳——
 * `bypassPermissions` 还额外要求显式传 `allowDangerouslySkipPermissions: true`。
 * 结果就是"本机明明设了免批准,远程还在一遍遍问"。这里把它显式读出来再传回去。
 *
 * 信任分层(与 Claude Code CLI 一致):
 *   local(.claude/settings.local.json) > project(.claude/settings.json) > user(~/.claude/settings.json)
 * 但 **project 层的提权模式一律忽略**——那个文件会被提交进仓库,克隆一个仓库不该
 * 就此获得在你机器上免批准执行的权限。
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk';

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
    return undefined; // 文件不存在 / 不是合法 JSON:当作没配
  }
}

export interface ResolvedPermission {
  mode: PermissionMode;
  /** bypassPermissions 必须配这个,否则 SDK 会悄悄回落成 default。 */
  allowDangerouslySkipPermissions: boolean;
  /** 这个模式是从哪来的,启动日志里说明用。 */
  source: 'tether-config' | 'local' | 'project' | 'user' | 'default';
}

/**
 * 定出本次会话该用的权限模式。
 * @param override ~/.tether.json 里显式写的 permissionMode(优先级最高)
 * @param cwd 会话的项目目录,用于找 .claude/settings.local.json
 */
export function resolvePermissionMode(override: string | undefined, cwd: string): ResolvedPermission {
  const pick = (mode: string, source: ResolvedPermission['source']): ResolvedPermission => ({
    mode: mode as PermissionMode,
    allowDangerouslySkipPermissions: mode === 'bypassPermissions',
    source,
  });

  if (override && VALID.has(override)) return pick(override, 'tether-config');

  // local 层:未入库的个人覆盖,提权也可信
  const local = readMode(join(cwd, '.claude', 'settings.local.json'));
  if (local && VALID.has(local)) return pick(local, 'local');

  // project 层:会被提交进仓库,所以**只认收紧、不认提权**——
  // 克隆一个仓库不该就此获得在你机器上免批准执行的权限。
  const project = readMode(join(cwd, '.claude', 'settings.json'));
  if (project && VALID.has(project) && !ESCALATING.has(project)) return pick(project, 'project');

  const user = readMode(join(homedir(), '.claude', 'settings.json'));
  if (user && VALID.has(user)) return pick(user, 'user');

  return pick('default', 'default');
}
