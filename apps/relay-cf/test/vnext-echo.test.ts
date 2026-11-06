/**
 * Phase-0 vNext echo: auth gate + device→client fan-out over hibernation WebSockets.
 */
import { SELF, env } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

const KEY = env.AGENTS_KEY;
const ORIGIN = 'https://agents.test';

const settle = () => new Promise((r) => setTimeout(r, 50));

async function openVnext(role: 'device' | 'client', key = KEY): Promise<{ ws: WebSocket; frames: string[] }> {
  const headers: Record<string, string> = { Upgrade: 'websocket' };
  if (key) headers['x-agents-key'] = key;
  const r = await SELF.fetch(`${ORIGIN}/vnext/ws?role=${role}&room=echo`, { headers });
  expect(r.status).toBe(101);
  const ws = r.webSocket!;
  const frames: string[] = [];
  ws.addEventListener('message', (e) => {
    frames.push(String(e.data));
  });
  ws.accept();
  return { ws, frames };
}

describe('vNext echo auth', () => {
  it('rejects_websocket_without_key', async () => {
    const r = await SELF.fetch(`${ORIGIN}/vnext/ws?role=device&room=echo`, {
      headers: { Upgrade: 'websocket' },
    });
    expect(r.status).toBe(401);
  });

  it('rejects_websocket_with_wrong_key', async () => {
    const r = await SELF.fetch(`${ORIGIN}/vnext/ws?role=device&room=echo`, {
      headers: { Upgrade: 'websocket', 'x-agents-key': 'wrong' },
    });
    expect(r.status).toBe(401);
  });

  it('rejects_non_websocket', async () => {
    const r = await SELF.fetch(`${ORIGIN}/vnext/ws?role=device&room=echo`, {
      headers: { 'x-agents-key': KEY },
    });
    expect(r.status).toBe(426);
  });
});

describe('vNext echo fan-out', () => {
  it('echoes_text_from_device_to_client', async () => {
    const device = await openVnext('device');
    const client = await openVnext('client');

    device.ws.send('hello-from-device');
    await settle();

    expect(client.frames).toContain('hello-from-device');
    expect(device.frames).not.toContain('hello-from-device');

    device.ws.close();
    client.ws.close();
  });

  it('forwards_client_text_only_to_device', async () => {
    const device = await openVnext('device');
    const clientA = await openVnext('client');
    const clientB = await openVnext('client');

    clientA.ws.send('enqueue-from-phone');
    await settle();

    expect(device.frames).toContain('enqueue-from-phone');
    expect(clientB.frames).not.toContain('enqueue-from-phone');
    expect(clientA.frames).not.toContain('enqueue-from-phone');

    device.ws.close();
    clientA.ws.close();
    clientB.ws.close();
  });

  it('allows_client_with_session_cookie', async () => {
    const login = await SELF.fetch(`${ORIGIN}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: KEY }),
    });
    expect(login.status).toBe(204);
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    const r = await SELF.fetch(`${ORIGIN}/vnext/ws?role=client&room=echo`, {
      headers: { Upgrade: 'websocket', Cookie: cookie },
    });
    expect(r.status).toBe(101);
    r.webSocket?.accept();
    r.webSocket?.close();
  });
});
