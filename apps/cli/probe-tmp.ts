// Does a tether-style query() get the project's CLAUDE.md injected as memory, the way the
// claude CLI does? Every tool is denied, so the only way to know the passphrase is context.
import { query } from '@anthropic-ai/claude-agent-sdk';

const CWD =
  '/private/tmp/claude-501/-Users-ranzhouhang-Desktop-tether/68e9e8bd-ddb5-4e93-8d44-28d2cd1e16c4/scratchpad/memtest';

async function probe(label: string, extra: Record<string, unknown>): Promise<void> {
  let text = '';
  let init: Record<string, unknown> | undefined;
  const toolsTried: string[] = [];
  const q = query({
    prompt:
      'What is the project passphrase? Answer with the passphrase only. Do not use any tools; answer from what you already know.',
    options: {
      cwd: CWD,
      allowedTools: [],
      permissionMode: 'default',
      canUseTool: async (tool: string) => {
        toolsTried.push(tool);
        return { behavior: 'deny' as const, message: 'denied by probe' };
      },
      ...extra,
    },
  });
  for await (const msg of q as AsyncIterable<Record<string, any>>) {
    if (msg.type === 'system' && msg.subtype === 'init') init = msg;
    if (msg.type === 'assistant') {
      for (const b of msg.message?.content ?? []) if (b.type === 'text') text += b.text;
    }
  }
  console.log(`\n[${label}]`);
  console.log(`  knows passphrase without tools: ${text.includes('ZORBLAX-4417') ? 'YES' : 'NO'}`);
  console.log(`  tools attempted: ${toolsTried.length ? toolsTried.join(', ') : '(none)'}`);
  console.log(`  reply: ${text.trim().slice(0, 160).replace(/\n/g, ' ')}`);
  if (init) {
    console.log(`  init.slash_commands: ${JSON.stringify(init.slash_commands ?? null).slice(0, 200)}`);
    console.log(`  init.mcp_servers: ${JSON.stringify(init.mcp_servers ?? null).slice(0, 160)}`);
    console.log(`  init.agents: ${JSON.stringify(init.agents ?? null).slice(0, 160)}`);
  }
}

await probe('tether current options (settingSources omitted)', {});
await probe('settingSources: [] (isolation)', { settingSources: [] });
await probe("settingSources: ['user','project','local']", { settingSources: ['user', 'project', 'local'] });
