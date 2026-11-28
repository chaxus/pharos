/**
 * Minimal MCP stdio server for the fleet brain (JSON-RPC + Content-Length).
 * Invoked as `agents mcp-fleet`. No permissionMode — only sandboxed fleet files.
 */
import { createInterface } from 'node:readline';
import { FLEET_MCP_TOOLS, callFleetTool } from './mcp-handlers.ts';

type JsonRpc = {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string };
};

function writeMessage(msg: JsonRpc): void {
  const body = Buffer.from(JSON.stringify(msg), 'utf8');
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

function reply(id: number | string | null | undefined, result: unknown): void {
  if (id === undefined || id === null) return;
  writeMessage({ jsonrpc: '2.0', id, result });
}

function fail(id: number | string | null | undefined, message: string): void {
  if (id === undefined || id === null) return;
  writeMessage({ jsonrpc: '2.0', id, error: { code: -32000, message } });
}

async function handle(msg: JsonRpc): Promise<void> {
  const method = msg.method ?? '';
  if (method === 'initialize') {
    reply(msg.id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'agents-fleet', version: '0.1.0' },
    });
    return;
  }
  if (method === 'notifications/initialized' || method === 'initialized') return;
  if (method === 'tools/list') {
    reply(msg.id, { tools: FLEET_MCP_TOOLS });
    return;
  }
  if (method === 'tools/call') {
    const name = String(msg.params?.name ?? '');
    const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
    const out = callFleetTool(name, args);
    reply(msg.id, {
      content: [{ type: 'text', text: out.text }],
      isError: !out.ok,
    });
    return;
  }
  if (method === 'ping') {
    reply(msg.id, {});
    return;
  }
  if (msg.id !== undefined && msg.id !== null) fail(msg.id, `Method not found: ${method}`);
}

/**
 * Run until stdin closes. Uses Content-Length framing; also accepts one JSON
 * object per line for local smoke tests.
 */
export async function runFleetMcpStdio(): Promise<void> {
  let buffer = Buffer.alloc(0);
  process.stdin.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (true) {
      const headerEnd = buffer.indexOf('\r\n\r\n');
      if (headerEnd === -1) break;
      const header = buffer.subarray(0, headerEnd).toString('utf8');
      const match = /Content-Length:\s*(\d+)/i.exec(header);
      if (!match) {
        // Fallback: try NDJSON line mode for the whole buffer.
        break;
      }
      const len = Number(match[1]);
      const start = headerEnd + 4;
      if (buffer.length < start + len) break;
      const body = buffer.subarray(start, start + len).toString('utf8');
      buffer = buffer.subarray(start + len);
      try {
        void handle(JSON.parse(body) as JsonRpc);
      } catch (e) {
        fail(null, e instanceof Error ? e.message : String(e));
      }
    }
  });

  // NDJSON convenience when a client speaks lines instead of Content-Length.
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) return;
    try {
      void handle(JSON.parse(trimmed) as JsonRpc);
    } catch {
      /* ignore partial Content-Length bodies that look like lines */
    }
  });

  await new Promise<void>((resolve) => {
    process.stdin.on('end', () => resolve());
    process.stdin.on('close', () => resolve());
  });
}

/** Launch config for SDK / ACP mcpServers pointing at this process's CLI. */
export function fleetBrainMcpLaunch(fleetHome: string): {
  command: string;
  args: string[];
  env: Record<string, string>;
} {
  const entry = process.argv[1] ?? 'agents';
  const args = entry.endsWith('.ts') ? ['--import', 'tsx/esm', entry, 'mcp-fleet'] : [entry, 'mcp-fleet'];
  return {
    command: process.execPath,
    args,
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] != null)),
      AGENTS_FLEET_HOME: fleetHome,
    },
  };
}
