/**
 * Control-plane E2E passphrase & WebAuthn Passkeys management cards,
 * rendered inside AccessPanel so AccessPanel stays modular and under 500 lines.
 */
import { effect, openUrl, signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { authHeaders } from '../lib/relay-api';

interface PasskeySummary {
  credentialId: string;
  label: string;
  createdAt: number;
}

export interface SecurityPanelSectionProps {
  origin: { (): string };
  sessionToken: { (): string };
  e2eKey: { (): string };
  onSaveE2eKey: (next: string) => void;
}

export function SecurityPanelSection(props: SecurityPanelSectionProps) {
  const e2eDraft = signal(props.e2eKey());
  const e2eNote = signal('');
  const passkeys = signal<PasskeySummary[]>([]);
  const pkNote = signal('');

  const loadPasskeys = async () => {
    try {
      const res = await fetch(`${props.origin().replace(/\/+$/, '')}/api/passkeys`, {
        headers: authHeaders(props.sessionToken()),
        credentials: 'include',
      });
      if (!res.ok) return;
      const data = (await res.json()) as { passkeys?: PasskeySummary[] };
      passkeys.set(data.passkeys ?? []);
    } catch {
      /* ignore transient errors */
    }
  };

  const revokePasskey = async (credentialId: string) => {
    pkNote.set('');
    try {
      const res = await fetch(
        `${props.origin().replace(/\/+$/, '')}/api/passkeys/${encodeURIComponent(credentialId)}`,
        {
          method: 'DELETE',
          headers: authHeaders(props.sessionToken()),
          credentials: 'include',
        },
      );
      if (!res.ok) {
        pkNote.set(`Failed to remove passkey (${res.status})`);
        return;
      }
      await loadPasskeys();
    } catch (e) {
      pkNote.set(e instanceof Error ? e.message : String(e));
    }
  };

  effect(() => {
    e2eDraft.set(props.e2eKey());
  });

  effect(() => {
    void props.origin();
    void props.sessionToken();
    void loadPasskeys();
  });

  return (
    <View class="gap-4">
      {/* Control-plane E2E Encryption */}
      <View class="rounded-(--radius) border border-border bg-background p-3 gap-2">
        <View class="flex-row justify-between items-center">
          <Text class="text-sm font-medium text-foreground">End-to-End Encryption (AES-256-GCM)</Text>
          <Text class={props.e2eKey() ? 'text-xs font-medium text-emerald-600' : 'text-xs text-muted-foreground'}>
            {props.e2eKey() ? '● Active' : 'Off'}
          </Text>
        </View>
        <Text class="text-xs text-muted-foreground">
          Optional shared passphrase matching `e2eKey` in `~/.config/agents/config.json`. Never leaves this client; the
          relay stores ciphertext only.
        </Text>
        <View class="flex-row gap-2 items-center">
          <Input
            class="flex-1 rounded-(--radius) border border-border px-2.5 py-1.5 text-xs text-foreground"
            value={e2eDraft()}
            onChange={(e) => e2eDraft.set(e.value)}
            placeholder="Shared E2E passphrase (leave blank to disable)"
          />
          <View
            role="button"
            onPress={() => {
              props.onSaveE2eKey(e2eDraft());
              e2eNote.set(e2eDraft().trim() ? 'E2E passphrase saved locally.' : 'E2E encryption disabled.');
            }}
            class="rounded-(--radius) bg-primary px-3 py-1.5"
          >
            <Text class="text-xs font-medium text-primary-foreground">Save</Text>
          </View>
        </View>
        <If when={e2eNote() !== ''}>
          <Text class="text-xs text-emerald-600">{e2eNote()}</Text>
        </If>
      </View>

      {/* WebAuthn Passkeys */}
      <View class="rounded-(--radius) border border-border bg-background p-3 gap-2">
        <View class="flex-row justify-between items-center">
          <Text class="text-sm font-medium text-foreground">Passkeys (Face ID / Touch ID) ({passkeys().length})</Text>
          <View class="flex-row gap-1.5">
            <View
              role="button"
              onPress={() => void openUrl(`${props.origin().replace(/\/+$/, '')}/app/passkey.html?mode=register`)}
              class="rounded-(--radius) bg-primary px-2.5 py-0.5"
            >
              <Text class="text-xs font-medium text-primary-foreground">Register</Text>
            </View>
            <View
              role="button"
              onPress={() => void loadPasskeys()}
              class="rounded-(--radius) border border-border px-2 py-0.5"
            >
              <Text class="text-xs text-muted-foreground">Refresh</Text>
            </View>
          </View>
        </View>
        <Text class="text-xs text-muted-foreground">
          Hardware-backed WebAuthn ES256 keys stored in your Directory Durable Object for passwordless re-login.
        </Text>
        <If when={pkNote() !== ''}>
          <Text class="text-xs text-red-500">{pkNote()}</Text>
        </If>
        <If when={passkeys().length === 0}>
          <Text class="text-xs text-muted-foreground">
            No passkeys registered yet. Use `/api/passkey/register/options` on a WebAuthn-capable browser to enroll.
          </Text>
        </If>
        <Each of={passkeys()}>
          {(pk) => (
            <View class="flex-row justify-between items-center rounded-(--radius) border border-border px-2.5 py-2">
              <View class="gap-0.5">
                <Text class="text-xs font-medium text-foreground">{pk().label}</Text>
                <Text class="text-xs font-mono text-muted-foreground">{pk().credentialId.slice(0, 20)}…</Text>
              </View>
              <View
                role="button"
                onPress={() => void revokePasskey(pk().credentialId)}
                class="rounded-(--radius) border border-red-500/40 px-2.5 py-1"
              >
                <Text class="text-xs text-red-500">Remove</Text>
              </View>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
