/**
 * Noop-style always-ready bottom chat composer on the Board screen.
 * Lets the user talk to an online machine's agent immediately without opening a modal.
 *
 * Note: nsh uses fine-grained reactivity — signal reads (`pickedHarness()`, `activeDevice()`,
 * `h().name`) must stay inside JSX prop expressions rather than captured in local variables
 * inside `<Each>` callbacks.
 */
import { effect, signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import type { DeviceSummary, DispatchPayload } from '../lib/control';
import { t } from '../lib/i18n';

export interface QuickChatBarProps {
  devices: { (): DeviceSummary[] };
  externalPrompt?: { (): string };
  onClearExternalPrompt?: () => void;
  onDispatch: (payload: DispatchPayload) => void;
}

const folderBase = (p: string): string => {
  const parts = p.replace(/\/+$/, '').split('/');
  return parts[parts.length - 1] || p;
};

export function QuickChatBar(props: QuickChatBarProps) {
  const pickedDeviceId = signal('');
  const pickedHarness = signal('');
  const pickedProfile = signal('');
  const pickedCwd = signal('');
  const draft = signal('');
  const asGoal = signal(false);
  const useWorktree = signal(false);
  const hint = signal('');

  effect(() => {
    const ext = props.externalPrompt?.() ?? '';
    if (!ext) return;
    draft.set(ext);
    props.onClearExternalPrompt?.();
  });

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

  const resolvedHarness = (): string => {
    const manual = pickedHarness().trim();
    const list = harnesses();
    if (manual && list.some((h) => h.name === manual)) return manual;
    return list[0]?.name ?? 'claude';
  };

  const profiles = (): { name: string; label: string }[] => {
    return activeDevice()?.profiles ?? [];
  };

  const recentProjects = (): string[] => {
    return (activeDevice()?.projects ?? []).slice(0, 4);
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
    const harness = resolvedHarness();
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
    <View class="rounded-xl border border-border bg-card/60 p-3.5 gap-2.5 mb-2">
      <If when={onlineDevices().length === 0}>
        <Text class="text-xs text-muted-foreground">{t('noDevices')}</Text>
      </If>

      <If when={onlineDevices().length > 0}>
        {/* Compact target bar: device + agent chips + mode + worktree */}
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
                    ? 'flex-row items-center gap-1 rounded-full bg-primary/10 border border-primary/50 px-2.5 py-0.5'
                    : 'flex-row items-center gap-1 rounded-full border border-border bg-background px-2.5 py-0.5'
                }
              >
                <Text class="text-[10px] text-emerald-500">●</Text>
                <Text class="text-xs font-medium text-foreground">{dev().name}</Text>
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
                  resolvedHarness() === h().name
                    ? 'rounded-full bg-primary px-2.5 py-0.5'
                    : 'rounded-full border border-border bg-background px-2.5 py-0.5'
                }
              >
                <Text
                  class={
                    resolvedHarness() === h().name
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
                ? 'rounded-full bg-primary/10 border border-primary/50 px-2.5 py-0.5'
                : 'rounded-full border border-border bg-background px-2.5 py-0.5'
            }
          >
            <Text class="text-xs text-foreground">{asGoal() ? '★ Fleet Goal' : 'Chat'}</Text>
          </View>

          <View
            role="button"
            onPress={() => useWorktree.set(!useWorktree())}
            class={
              useWorktree()
                ? 'rounded-full bg-emerald-500/15 border border-emerald-500/60 px-2.5 py-0.5'
                : 'rounded-full border border-border bg-background px-2.5 py-0.5'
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
                  ? 'rounded-full bg-primary/10 border border-primary/50 px-2.5 py-0.5'
                  : 'rounded-full border border-border bg-background px-2.5 py-0.5'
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
                      ? 'rounded-full bg-primary/10 border border-primary/50 px-2.5 py-0.5'
                      : 'rounded-full border border-border bg-background px-2.5 py-0.5'
                  }
                >
                  <Text class="text-xs text-foreground">{p().label}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>

        {/* Quick project chips + working folder input */}
        <View class="gap-1.5">
          <If when={recentProjects().length > 1}>
            <View class="flex-row flex-wrap gap-1 items-center">
              <Each of={recentProjects()}>
                {(proj) => (
                  <View
                    role="button"
                    onPress={() => pickedCwd.set(proj())}
                    class={
                      resolvedCwd() === proj()
                        ? 'rounded-md bg-muted border border-border px-2 py-0.5'
                        : 'rounded-md px-2 py-0.5'
                    }
                  >
                    <Text class="text-[11px] font-mono text-muted-foreground">{folderBase(proj())}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
          <Input
            class="rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs font-mono text-muted-foreground"
            value={pickedCwd() || (activeDevice()?.projects[0] ?? '')}
            onChange={(e) => pickedCwd.set(e.value)}
            placeholder="Working folder (defaults to ~, e.g. ~/Desktop/pharos)"
          />
        </View>

        <If when={hint() !== ''}>
          <Text class="text-xs text-amber-600">{hint()}</Text>
        </If>

        <View class="flex-row gap-2 items-center">
          <Input
            class="flex-1 rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground"
            value={draft()}
            onChange={(e) => draft.set(e.value)}
            onSubmit={send}
            submitBehavior="submit"
            returnKeyType="send"
            placeholder={t('quickChatPlaceholder')}
          />
          <View role="button" onPress={send} class="rounded-lg bg-primary px-4 py-2.5">
            <Text class="text-sm font-medium text-primary-foreground">{t('send')}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}
