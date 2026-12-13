import { describe, it, expect } from 'vitest';
import { openPrompt, openSessionEvent, sealPrompt, sealSessionEvent, type SessionEvent } from '@alixex/agents-protocol';

describe('control-plane optional E2E encryption', () => {
  it('seals and opens SessionEvents with AES-256-GCM', async () => {
    const secret = 'correct-horse-battery-staple';
    const event: SessionEvent = { kind: 'text', text: 'Refactored worktree.ts', ts: 123456 };
    const sealed = await sealSessionEvent(secret, event);
    expect(sealed.kind).toBe('e2e');
    expect(JSON.stringify(sealed)).not.toContain('Refactored');

    const opened = await openSessionEvent(secret, sealed);
    expect(opened).toEqual(event);

    const wrong = await openSessionEvent('wrong-secret', sealed);
    expect(wrong.kind).toBe('status');
    if (wrong.kind === 'status') expect(wrong.status).toBe('error');
  });

  it('seals and opens prompts while passing plaintext through untouched', async () => {
    const secret = 'my-e2e-passphrase';
    expect(await openPrompt('', 'plain hello')).toBe('plain hello');

    const sealed = await sealPrompt(secret, 'ship release v2');
    expect(sealed.startsWith('e2e:v1:')).toBe(true);
    expect(sealed).not.toContain('release');
    expect(await openPrompt(secret, sealed)).toBe('ship release v2');
    await expect(openPrompt('bad-key', sealed)).rejects.toThrow(/Failed to decrypt/);
  });
});
