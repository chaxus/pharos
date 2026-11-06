/**
 * Pairing token → isolated DO rooms (different tokens must not see each other).
 */
import { SELF, env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';
const settle = () => new Promise((r) => setTimeout(r, 50));

async function openWithToken(role: 'device' | 'client', token: string): Promise<{ ws: WebSocket; frames: string[] }> {
  const r = await SELF.fetch(`${ORIGIN}/vnext/ws?role=${role}&token=${encodeURIComponent(token)}`, {
    headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
  });
  expect(r.status).toBe(101);
  const ws = r.webSocket!;
  const frames: string[] = [];
  ws.addEventListener('message', (e) => frames.push(String(e.data)));
  ws.accept();
  return { ws, frames };
}

describe('vNext pairing rooms', () => {
  it('same_token_shares_a_room', async () => {
    const device = await openWithToken('device', 'pair-token-alpha-01');
    const client = await openWithToken('client', 'pair-token-alpha-01');
    device.ws.send('shared-room');
    await settle();
    expect(client.frames).toContain('shared-room');
    device.ws.close();
    client.ws.close();
  });

  it('different_tokens_do_not_see_each_other', async () => {
    const aDevice = await openWithToken('device', 'pair-token-alpha-01');
    const bClient = await openWithToken('client', 'pair-token-beta-9999');
    aDevice.ws.send('secret-for-alpha');
    await settle();
    expect(bClient.frames).not.toContain('secret-for-alpha');
    aDevice.ws.close();
    bClient.ws.close();
  });

  it('rejects_short_token', async () => {
    const r = await SELF.fetch(`${ORIGIN}/vnext/ws?role=device&token=short`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': KEY },
    });
    expect(r.status).toBe(400);
  });
});
