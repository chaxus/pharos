/**
 * Cursor / Claude Desktop-style single elevated composer card:
 * - Spacious prompt input at top (immediate visual focus).
 * - Compact single-row bottom control bar with device, harness, profile, worktree,
 *   collapsible working-directory chip, and Send button.
 * - Optional pickers expand inline only when tapped, eliminating 4-row form clutter.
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
  const clean = p.replace(/\/+$/, '');
  if (!clean || clean === '~') return '~';
  const parts = clean.split('/');
  return parts[parts.length - 1] || clean;
};

export function QuickChatBar(props: QuickChatBarProps) {
  const pickedDeviceId = signal('');
  const pickedHarness = signal('');
  const pickedProfile = signal('');
  const pickedCwd = signal('');
  const draft = signal('');
  const asGoal = signal(false);
  const useWorktree = signal(false);
  const openTray = signal<'none' | 'folder' | 'harness' | 'profile'>('none');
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

  const resolvedHarness = (): { name: string; label: string } => {
    const manual = pickedHarness().trim();
    const list = harnesses();
    return list.find((h) => h.name === manual) ?? list[0] ?? { name: 'claude', label: 'Claude Code' };
  };

  const profiles = (): { name: string; label: string }[] => activeDevice()?.profiles ?? [];

  const resolvedProfileLabel = (): string => {
    const p = profiles().find((item) => item.name === pickedProfile());
    return p ? p.label : t('profileDefault');
  };

  const recentProjects = (): string[] => (activeDevice()?.projects ?? []).slice(0, 5);

  const resolvedCwd = (): string => {
    const manual = pickedCwd().trim();
    if (manual) return manual;
    return activeDevice()?.projects[0] ?? '~';
  };

  const toggleTray = (next: 'folder' | 'harness' | 'profile') => {
    openTray.set(openTray() === next ? 'none' : next);
  };

  const send = () => {
    const dev = activeDevice();
    if (!dev) {
      hint.set('No online machine yet');
      return;
    }
    const text = draft().trim();
    if (!text) return;
    hint.set('');
    draft.set('');
    openTray.set('none');
    const profile = pickedProfile().trim();
    props.onDispatch({
      deviceId: dev.id,
      harness: resolvedHarness().name,
      cwd: resolvedCwd(),
      prompt: text,
      goal: asGoal(),
      ...(profile ? { profile } : {}),
      ...(useWorktree() ? { worktree: true } : {}),
    });
  };

  return (
    <View class="rounded-2xl border border-border bg-background p-3.5 gap-2.5 mb-2">
      <If when={onlineDevices().length === 0}>
        <Text class="text-xs text-muted-foreground">{t('noDevices')}</Text>
      </If>

      <If when={onlineDevices().length > 0}>
        {/* Primary prompt input */}
        <Input
          class="w-full px-1 py-1.5 text-sm text-foreground"
          value={draft()}
          onChange={(e) => draft.set(e.value)}
          onSubmit={send}
          submitBehavior="submit"
          returnKeyType="send"
          placeholder={t('quickChatPlaceholder')}
        />

        {/* Optional expandable inline tray (only shown when user clicks a selector pill) */}
        <If when={openTray() === 'harness'}>
          <View class="flex-row flex-wrap gap-1.5 pt-1 border-t border-border/60">
            <Each of={harnesses()}>
              {(h) => (
                <View
                  role="button"
                  onPress={() => {
                    pickedHarness.set(h().name);
                    openTray.set('none');
                  }}
                  class={
                    resolvedHarness().name === h().name
                      ? 'rounded-full bg-primary px-2.5 py-0.5'
                      : 'rounded-full border border-border px-2.5 py-0.5'
                  }
                >
                  <Text
                    class={
                      resolvedHarness().name === h().name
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
                  ? 'rounded-full bg-amber-500/15 border border-amber-500/50 px-2.5 py-0.5'
                  : 'rounded-full border border-border px-2.5 py-0.5'
              }
            >
              <Text class="text-xs text-foreground">{asGoal() ? '★ Fleet Goal' : 'Mode: Chat'}</Text>
            </View>
          </View>
        </If>

        <If when={openTray() === 'profile' && profiles().length > 0}>
          <View class="flex-row flex-wrap gap-1.5 pt-1 border-t border-border/60">
            <View
              role="button"
              onPress={() => {
                pickedProfile.set('');
                openTray.set('none');
              }}
              class={
                pickedProfile() === ''
                  ? 'rounded-full bg-primary/10 border border-primary/50 px-2.5 py-0.5'
                  : 'rounded-full border border-border px-2.5 py-0.5'
              }
            >
              <Text class="text-xs text-foreground">{t('profileDefault')}</Text>
            </View>
            <Each of={profiles()}>
              {(p) => (
                <View
                  role="button"
                  onPress={() => {
                    pickedProfile.set(p().name);
                    openTray.set('none');
                  }}
                  class={
                    pickedProfile() === p().name
                      ? 'rounded-full bg-primary/10 border border-primary/50 px-2.5 py-0.5'
                      : 'rounded-full border border-border px-2.5 py-0.5'
                  }
                >
                  <Text class="text-xs text-foreground">{p().label}</Text>
                </View>
              )}
            </Each>
          </View>
        </If>

        <If when={openTray() === 'folder'}>
          <View class="gap-1.5 pt-1.5 border-t border-border/60">
            <If when={recentProjects().length > 0}>
              <View class="flex-row flex-wrap gap-1">
                <Each of={recentProjects()}>
                  {(proj) => (
                    <View
                      role="button"
                      onPress={() => {
                        pickedCwd.set(proj());
                        openTray.set('none');
                      }}
                      class="rounded-md bg-muted px-2 py-0.5"
                    >
                      <Text class="text-[11px] font-mono text-foreground">{folderBase(proj())}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
            <Input
              class="rounded-lg border border-border bg-muted/20 px-2.5 py-1.5 text-xs font-mono text-foreground"
              value={pickedCwd() || (activeDevice()?.projects[0] ?? '')}
              onChange={(e) => pickedCwd.set(e.value)}
              placeholder="~/projects/my-repo"
            />
          </View>
        </If>

        <If when={hint() !== ''}>
          <Text class="text-xs text-amber-600">{hint()}</Text>
        </If>

        {/* Single compact bottom action bar */}
        <View class="flex-row flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-border/60">
          <View class="flex-row flex-wrap items-center gap-1.5">
            {/* Online device chip (cycles if multiple online) */}
            <View
              role="button"
              onPress={() => {
                const list = onlineDevices();
                if (list.length <= 1) return;
                const idx = list.findIndex((d) => d.id === activeDevice()?.id);
                const next = list[(idx + 1) % list.length]!;
                pickedDeviceId.set(next.id);
                pickedCwd.set(next.projects[0] ?? '');
              }}
              class="flex-row items-center gap-1 rounded-full bg-muted/60 px-2.5 py-1"
            >
              <Text class="text-[9px] text-emerald-500">●</Text>
              <Text class="text-xs font-medium text-foreground">{activeDevice()?.name ?? 'machine'}</Text>
            </View>

            {/* Harness selector pill */}
            <View
              role="button"
              onPress={() => toggleTray('harness')}
              class="rounded-full border border-border bg-background px-2.5 py-1"
            >
              <Text class="text-xs text-foreground">
                {asGoal() ? '★ ' : ''}
                {resolvedHarness().label} ▾
              </Text>
            </View>

            {/* Profile selector pill (only when device advertises profiles) */}
            <If when={profiles().length > 0}>
              <View
                role="button"
                onPress={() => toggleTray('profile')}
                class={
                  pickedProfile()
                    ? 'rounded-full bg-primary/10 border border-primary/40 px-2.5 py-1'
                    : 'rounded-full border border-border bg-background px-2.5 py-1'
                }
              >
                <Text class="text-xs text-foreground">{resolvedProfileLabel()} ▾</Text>
              </View>
            </If>

            {/* Worktree toggle pill */}
            <View
              role="button"
              onPress={() => useWorktree.set(!useWorktree())}
              class={
                useWorktree()
                  ? 'rounded-full bg-emerald-500/15 border border-emerald-500/60 px-2.5 py-1'
                  : 'rounded-full border border-border bg-background px-2.5 py-1'
              }
            >
              <Text class="text-xs text-foreground">⎇ {t('worktreeToggle')}</Text>
            </View>

            {/* Compact folder chip */}
            <View
              role="button"
              onPress={() => toggleTray('folder')}
              class="rounded-full border border-border bg-background px-2.5 py-1"
            >
              <Text class="text-xs font-mono text-muted-foreground">{folderBase(resolvedCwd())} ▾</Text>
            </View>
          </View>

          <View
            role="button"
            onPress={send}
            class={
              draft().trim() ? 'rounded-full bg-primary px-3.5 py-1.5' : 'rounded-full bg-primary/40 px-3.5 py-1.5'
            }
          >
            <Text class="text-xs font-semibold text-primary-foreground">↑ {t('send')}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}
