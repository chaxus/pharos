import { describe, it, expect } from 'vitest';
import { SELF, env } from 'cloudflare:test';

const KEY = env.AGENTS_KEY;
const AUTH = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' };

describe('POST /api/intake', () => {
  it('rejects unauthenticated requests with 401', async () => {
    const res = await SELF.fetch('http://example.com/api/intake', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'fix bug', harness: 'claude', cwd: '/repo' }),
    });
    expect(res.status).toBe(401);
  });

  it('validates required prompt and harness fields', async () => {
    const noPrompt = await SELF.fetch('http://example.com/api/intake', {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ harness: 'claude' }),
    });
    expect(noPrompt.status).toBe(400);

    const noHarness = await SELF.fetch('http://example.com/api/intake', {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({ prompt: 'fix bug', cwd: '/repo' }),
    });
    expect(noHarness.status).toBe(400);
  });

  it('dispatches task.new with worktree + goal to an online device CLI', async () => {
    const wsRes = await SELF.fetch('https://agents.test/ws?role=cli&device=intake-dev&name=IntakeBox', {
      headers: { upgrade: 'websocket', 'x-agents-key': KEY },
    });
    expect(wsRes.status).toBe(101);
    const cliWs = wsRes.webSocket!;
    cliWs.accept();

    const received: Record<string, unknown>[] = [];
    cliWs.addEventListener('message', (ev) => {
      if (typeof ev.data === 'string') received.push(JSON.parse(ev.data) as Record<string, unknown>);
    });

    const res = await SELF.fetch('http://example.com/api/intake', {
      method: 'POST',
      headers: AUTH,
      body: JSON.stringify({
        source: 'github',
        title: 'Issue #42',
        url: 'https://github.com/org/repo/issues/42',
        prompt: 'Fix flaky auth test',
        harness: 'claude',
        cwd: '/srv/repo',
        deviceId: 'intake-dev',
      }),
    });
    expect(res.status).toBe(202);
    const body = (await res.json()) as { ok: boolean; sessionId: string; deviceId: string; worktree: boolean };
    expect(body.ok).toBe(true);
    expect(body.deviceId).toBe('intake-dev');
    expect(body.worktree).toBe(true);

    // Wait briefly for the DO to flush the task.new frame to the CLI socket.
    await new Promise((r) => setTimeout(r, 30));
    const taskFrame = received.find((m) => m.t === 'task.new');
    expect(taskFrame).toBeDefined();
    expect(taskFrame?.sessionId).toBe(body.sessionId);
    expect(taskFrame?.harness).toBe('claude');
    expect(taskFrame?.worktree).toBe(true);
    expect(taskFrame?.goal).toBe(true);
    expect(String(taskFrame?.prompt)).toContain('[github] Issue #42');
    expect(String(taskFrame?.prompt)).toContain('Fix flaky auth test');

    cliWs.close();
  });
});
