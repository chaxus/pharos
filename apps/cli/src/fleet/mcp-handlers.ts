/**
 * Fleet brain tool handlers — shared by the MCP stdio server and tests.
 * Sandbox is the same path rules as `fleet.list` / `read` / `write`.
 */
import { ensureChannelsDir, fleetList, fleetRead, fleetWrite } from './files.ts';

export type McpToolResult = { ok: true; text: string } | { ok: false; text: string };

export function fleetToolList(dir: string, home?: string): McpToolResult {
  try {
    ensureChannelsDir(home);
    const entries = fleetList(dir || 'memory', home);
    return {
      ok: true,
      text: entries.length
        ? entries.map((e) => `${e.path}\t${e.bytes}B\t${new Date(e.updatedAt).toISOString()}`).join('\n')
        : '(empty)',
    };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : String(e) };
  }
}

export function fleetToolRead(path: string, home?: string): McpToolResult {
  try {
    const file = fleetRead(path, home);
    return { ok: true, text: file.content };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : String(e) };
  }
}

export function fleetToolWrite(path: string, content: string, home?: string): McpToolResult {
  try {
    const written = fleetWrite(path, content, home);
    return { ok: true, text: `wrote ${written.path} (${written.bytes} bytes)` };
  } catch (e) {
    return { ok: false, text: e instanceof Error ? e.message : String(e) };
  }
}

export const FLEET_MCP_TOOLS = [
  {
    name: 'fleet_list',
    description: 'List Markdown files under a fleet subdirectory (memory, channels, policies, tasks, …).',
    inputSchema: {
      type: 'object',
      properties: { dir: { type: 'string', description: 'Relative directory, e.g. memory' } },
      required: ['dir'],
    },
  },
  {
    name: 'fleet_read',
    description: 'Read one fleet file (path relative to the fleet home).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'fleet_write',
    description: 'Write one fleet file (same path sandbox as fleet_read).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
  },
] as const;

export function callFleetTool(name: string, args: Record<string, unknown>): McpToolResult {
  if (name === 'fleet_list') return fleetToolList(String(args.dir ?? 'memory'));
  if (name === 'fleet_read') return fleetToolRead(String(args.path ?? ''));
  if (name === 'fleet_write') return fleetToolWrite(String(args.path ?? ''), String(args.content ?? ''));
  return { ok: false, text: `unknown tool: ${name}` };
}
