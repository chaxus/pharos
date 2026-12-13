/**
 * Noop-style always-ready bottom chat composer on the Board screen.
 * Lets the user talk to an online machine's agent immediately without opening a modal.
 *
 * Note: nsh uses fine-grained reactivity — signal reads (`pickedHarness()`, `activeDevice()`,
 * `h().name`) must stay inside JSX prop expressions rather than captured in local variables
 * inside `<Each>` callbacks.
 */
import { signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import type { DeviceSummary, DispatchPayload } from '../lib/control';
import { t } from '../lib/i18n';

export interface QuickChatBarProps {
  devices: { (): DeviceSummary[] };
  onDispatch: (payload: DispatchPayload) => void;
}

export function QuickChatBar(props: QuickChatBarProps) {
  const pickedDeviceId = signal('');
  const pickedHarness = signal('');
  const pickedProfile = signal('');
  const pickedCwd = signal('');
  const draft = signal('');
  const asGoal = signal(false);
  const useWorktree = signal(false);
  const hint = signal('');

  const onlineDevices = () => props.devices().filter((d) => d.online);

  const activeDevice = (): DeviceSummary | undefined => {
    const list = onlineDevices();
    return list.find((d) => d.id === pickedDeviceId()) ?? list[0];
  };

  const harnesses = (): { name: string; label: string }[] => {
    const dev = activeDevice();
    if (!dev) return [];
    if (dev.harnesses && dev.harnesses.length > 0) return dev.harnesses;
    return [{ name: 'claude', label: 'Claude Code' }];
  };

  const profiles = (): { name: string; label: string }[] => {
    return activeDevice()?.profiles ?? [];
  };

  const resolvedCwd = (): string => {
    const manual = pickedCwd().trim();
    if (manual) return manual;
    const dev = activeDevice();
    return dev?.projects[0] ?? '~';
  };

  const send = () => {
    const dev = activeDevice();
    if (!dev) {
      hint.set('No online machine yet');
      return;
    }
    const harness = pickedHarness().trim();
    if (!harness) {
      hint.set('Tap an agent above first (e.g. Cursor or Claude Code)');
      return;
    }
    const cwd = resolvedCwd();
    const text = draft().trim();
    if (!text) return;
    hint.set('');
    draft.set('');
    const profile = pickedProfile().trim();
    props.onDispatch({
      deviceId: dev.id,
      harness,
      cwd,
      prompt: text,
      goal: asGoal(),
      ...(profile ? { profile } : {}),
      ...(useWorktree() ? { worktree: true } : {}),
    });
  };

  return (
    <View class="rounded-(--radius) border border-border bg-background p-3 gap-2 mb-3">
      <If when={onlineDevices().length === 0}>
        <Text class="text-xs text-muted-foreground">{t('noDevices')}</Text>
      </If>

      <If when={onlineDevices().length > 0}>
        {/* Compact target bar: device + agent chips + mode toggle */}
        <View class="flex-row flex-wrap gap-1.5 items-center">
          <Each of={onlineDevices()}>
            {(dev) => (
              <View
                role="button"
                onPress={() => {
                  pickedDeviceId.set(dev().id);
                  pickedCwd.set(dev().projects[0] ?? '');
                  hint.set('');
                }}
                class={
                  activeDevice()?.id === dev().id
                    ? 'rounded-(--radius) bg-primary/15 border border-primary px-2 py-0.5'
                    : 'rounded-(--radius) border border-border px-2 py-0.5'
                }
              >
                <Text class="text-xs text-foreground">● {dev().name}</Text>
              </View>
            )}
          </Each>

          <Each of={harnesses()}>
            {(h) => (
              <View
                role="button"
                onPress={() => {
                  pickedHarness.set(h().name);
                  hint.set('');
                }}
                class={
                  pickedHarness() === h().name
                    ? 'rounded-(--radius) bg-primary px-2.5 py-0.5'
                    : 'rounded-(--radius) border border-border px-2.5 py-0.5'
                }
              >
                <Text
                  class={
                    pickedHarness() === h().name
                      ? 'text-xs font-medium text-primary-foreground'
                      : 'text-xs text-foreground'
                  }
                >
                  {h().label}
                </Text>
              </View>
            )}
          </Each>

          <View
            role="button"
            onPress={() => asGoal.set(!asGoal())}
            class={
              asGoal()
                ? 'rounded-(--radius) bg-primary/15 border border-primary px-2 py-0.5'
                : 'rounded-(--radius) border border-border px-2 py-0.5'
            }
          >
            <Text class="text-xs text-foreground">{asGoal() ? '★ Fleet Goal' : 'Chat'}</Text>
          </View>

          <View
            role="button"
            onPress={() => useWorktree.set(!useWorktree())}
            class={
              useWorktree()
                ? 'rounded-(--radius) bg-primary/15 border border-primary px-2 py-0.5'
                : 'rounded-(--radius) border border-border px-2 py-0.5'
            }
          >
            <Text class="text-xs text-foreground">⎇ {t('worktreeToggle')}</Text>
          </View>
        </View>

        {/* Optional Provider Profile chips (Magpie / DeepSeek / Ollama / custom profiles) */}
        <If when={profiles().length > 0}>
          <View class="flex-row flex-wrap gap-1.5 items-center">
            <View
              role="button"
              onPress={() => pickedProfile.set('')}
              class={
                pickedProfile() === ''
                  ? 'rounded-(--radius) bg-primary/15 border border-primary px-2 py-0.5'
                  : 'rounded-(--radius) border border-border px-2 py-0.5'
              }
            >
              <Text class="text-xs text-foreground">{t('profileDefault')}</Text>
            </View>
            <Each of={profiles()}>
              {(p) => (
                <View
                  role="button"
                  onPress={() => pickedProfile.set(p().name)}
                  class={
                    pickedProfile() === p().name
                      ? 'rounded-(--radius) bg-primary/15 border border-primary px-2 py-0.5'
                      : 'rounded-(--radius) border border-border px-2 py-0.5'
                  }
                >
                  <Text class="text-xs text-foreground">{p().label}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>

        <Input
          class="rounded-(--radius) border border-border px-2.5 py-1 text-xs font-mono text-muted-foreground"
          value={pickedCwd() || (activeDevice()?.projects[0] ?? '')}
          onChange={(e) => pickedCwd.set(e.value)}
          placeholder="Working folder (defaults to ~, e.g. ~/Desktop/pharos)"
        />

        <If when={hint() !== ''}>
          <Text class="text-xs text-amber-600">{hint()}</Text>
        </If>

        <View class="flex-row gap-2 items-center">
          <Input
            class="flex-1 rounded-(--radius) border border-border px-3 py-2 text-foreground"
            value={draft()}
            onChange={(e) => draft.set(e.value)}
            onSubmit={send}
            submitBehavior="submit"
            returnKeyType="send"
            placeholder={t('quickChatPlaceholder')}
          />
          <View role="button" onPress={send} class="rounded-(--radius) bg-primary px-4 py-2">
            <Text class="text-sm font-medium text-primary-foreground">{t('send')}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}
