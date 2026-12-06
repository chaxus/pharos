import { env, SELF } from 'cloudflare:test';
import { describe, it, expect, beforeEach } from 'vitest';
import type { RelayToWeb } from '@agents/protocol';

const KEY = env.AGENTS_KEY;

async function loginBearer(
  key: string,
): Promise<{ status: number; session?: string; userId?: string; isOwner?: boolean }> {
  const res = await SELF.fetch('http://localhost/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, token: true }),
  });
  if (res.status !== 200) return { status: res.status };
  const body = (await res.json()) as { session: string; userId: string; isOwner: boolean };
  return { status: 200, ...body };
}

function nextMsg(ws: WebSocket): Promise<RelayToWeb> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for ws message')), 3000);
    const onMsg = (ev: MessageEvent) => {
      clearTimeout(timer);
      ws.removeEventListener('message', onMsg);
      resolve(JSON.parse(String(ev.data)) as RelayToWeb);
    };
    ws.addEventListener('message', onMsg);
  });
}

describe('built-in sub-accounts (no external SSO required)', () => {
  beforeEach(async () => {
    // Clean any leftover sub-accounts created by previous tests.
    const owner = await loginBearer(KEY);
    if (!owner.session) return;
    const res = await SELF.fetch('http://localhost/api/accounts', {
      headers: { Authorization: `Bearer ${owner.session}` },
    });
    if (res.status === 200) {
      const data = (await res.json()) as { accounts: Array<{ userId: string }> };
      for (const a of data.accounts) {
        await SELF.fetch(`http://localhost/api/accounts/${encodeURIComponent(a.userId)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${owner.session}` },
        });
      }
    }
  });

  it('owner creates sub-account, sub-account logs in, and non-owner cannot manage accounts', async () => {
    const owner = await loginBearer(KEY);
    expect(owner.status).toBe(200);
    expect(owner.isOwner).toBe(true);

    const createRes = await SELF.fetch('http://localhost/api/accounts', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `Bearer ${owner.session}`,
      },
      body: JSON.stringify({ handle: 'alice-work' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { userId: string; handle: string; key: string };
    expect(created.userId.startsWith('acct:')).toBe(true);
    expect(created.handle).toBe('alice-work');
    expect(created.key.startsWith('phk_')).toBe(true);

    // Listing never exposes plaintext keys.
    const listRes = await SELF.fetch('http://localhost/api/accounts', {
      headers: { Authorization: `Bearer ${owner.session}` },
    });
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).toContain('alice-work');
    expect(listText).not.toContain(created.key);

    // Sub-account signs in with phk_ key.
    const sub = await loginBearer(created.key);
    expect(sub.status).toBe(200);
    expect(sub.userId).toBe(created.userId);
    expect(sub.isOwner).toBe(false);

    // /api/me?info=1 reports identity.
    const meRes = await SELF.fetch('http://localhost/api/me?info=1', {
      headers: { Authorization: `Bearer ${sub.session}` },
    });
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual({ userId: created.userId, isOwner: false });

    // Sub-account cannot list/create/delete accounts.
    for (const req of [
      SELF.fetch('http://localhost/api/accounts', { headers: { Authorization: `Bearer ${sub.session}` } }),
      SELF.fetch('http://localhost/api/accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${sub.session}` },
        body: JSON.stringify({ handle: 'bob' }),
      }),
      SELF.fetch(`http://localhost/api/accounts/${encodeURIComponent(created.userId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${sub.session}` },
      }),
    ]) {
      expect((await req).status).toBe(403);
    }
  });

  it('isolates sub-account devices from owner and revokes access immediately on delete', async () => {
    const owner = await loginBearer(KEY);
    const created = (await (
      await SELF.fetch('http://localhost/api/accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${owner.session}` },
        body: JSON.stringify({ handle: 'isolated-box' }),
      })
    ).json()) as { userId: string; key: string };

    const sub = await loginBearer(created.key);
    expect(sub.status).toBe(200);

    // Connect a CLI device under the sub-account's phk_ key.
    const cliRes = await SELF.fetch('http://localhost/ws?role=cli&device=sub-mac&name=SubMac', {
      headers: { Upgrade: 'websocket', 'x-agents-key': created.key },
    });
    expect(cliRes.status).toBe(101);
    const cliWs = cliRes.webSocket!;
    cliWs.accept();
    cliWs.send(JSON.stringify({ t: 'hello', deviceId: 'sub-mac', name: 'SubMac', projects: ['/tmp/p'] }));

    // Sub-account web client sees SubMac.
    const subWebRes = await SELF.fetch('http://localhost/ws?role=web', {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${sub.session}` },
    });
    expect(subWebRes.status).toBe(101);
    const subWebWs = subWebRes.webSocket!;
    subWebWs.accept();
    const subSnap = await nextMsg(subWebWs);
    expect(subSnap.t).toBe('snapshot');
    if (subSnap.t === 'snapshot') {
      expect(subSnap.devices.some((d) => d.id === 'sub-mac')).toBe(true);
    }

    // Owner web client does NOT see SubMac.
    const ownerWebRes = await SELF.fetch('http://localhost/ws?role=web', {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${owner.session}` },
    });
    expect(ownerWebRes.status).toBe(101);
    const ownerWebWs = ownerWebRes.webSocket!;
    ownerWebWs.accept();
    const ownerSnap = await nextMsg(ownerWebWs);
    expect(ownerSnap.t).toBe('snapshot');
    if (ownerSnap.t === 'snapshot') {
      expect(ownerSnap.devices.some((d) => d.id === 'sub-mac')).toBe(false);
    }

    cliWs.close();
    subWebWs.close();
    ownerWebWs.close();

    // Owner revokes/deletes the sub-account.
    const delRes = await SELF.fetch(`http://localhost/api/accounts/${encodeURIComponent(created.userId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${owner.session}` },
    });
    expect(delRes.status).toBe(200);

    // Previously issued phk_ key and v1.session are immediately rejected.
    expect((await loginBearer(created.key)).status).toBe(401);
    const meAfter = await SELF.fetch('http://localhost/api/me', {
      headers: { Authorization: `Bearer ${sub.session}` },
    });
    expect(meAfter.status).toBe(401);
    const wsAfter = await SELF.fetch('http://localhost/ws?role=web', {
      headers: { Upgrade: 'websocket', Authorization: `Bearer ${sub.session}` },
    });
    expect(wsAfter.status).toBe(401);
  });
});
