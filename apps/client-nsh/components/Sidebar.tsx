/**
 * Noop-style left navigation rail: brand, "+ New Chat", Needs You badge list,
 * devices & sessions list, and bottom utility tabs (Fleet / Usage / Screen).
 */
import { Scroll, signal, Text, View } from 'nsh';
import type { DeviceSummary, NeedsYouItem } from '../lib/control';
import { locale, t } from '../lib/i18n';

export type MainPane = 'chat' | 'fleet' | 'usage' | 'screen' | 'access';

export interface SidebarProps {
  connState: { (): string };
  devices: { (): DeviceSummary[] };
  needsYou: { (): NeedsYouItem[] };
  activePane: { (): MainPane };
  activeSessionId: { (): string | null };
  onNewChat: () => void;
  onSelectSession: (deviceId: string, sessionId: string) => void;
  onSelectPane: (pane: MainPane) => void;
  onToggleLang: () => void;
  onSignOut: () => void;
}

export function Sidebar(props: SidebarProps) {
  const showStaleOffline = signal(false);
  const visibleDevices = () => props.devices().filter((d) => d.online || d.sessions.length > 0 || showStaleOffline());
  const hiddenOfflineCount = () => props.devices().filter((d) => !d.online && d.sessions.length === 0).length;

  return (
    <View class="w-64 border-r border-border bg-muted/20 flex-col justify-between p-3 gap-3">
      {/* Brand + New Chat */}
      <View class="gap-2.5">
        <View class="flex-row justify-between items-center px-0.5">
          <View class="gap-0.5">
            <Text class="text-base font-semibold tracking-tight text-foreground">Pharos</Text>
            <View class="flex-row items-center gap-1">
              <Text
                class={
                  props.connState() === 'connected'
                    ? 'text-[10px] text-emerald-500'
                    : 'text-[10px] text-muted-foreground'
                }
              >
                ●
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                {props.connState() === 'connected' ? t('connectedLabel') : props.connState()}
              </Text>
            </View>
          </View>
          <View
            role="button"
            onPress={props.onToggleLang}
            class="rounded-md border border-border bg-background px-2 py-1"
          >
            <Text class="text-xs text-muted-foreground">{locale() === 'zh' ? 'EN' : '中文'}</Text>
          </View>
        </View>

        <View role="button" onPress={props.onNewChat} class="rounded-lg bg-primary px-3 py-2 items-center">
          <Text class="text-xs font-medium text-primary-foreground">{t('newChat')}</Text>
        </View>
      </View>

      {/* Scrollable Needs You + Devices & Sessions */}
      <Scroll class="flex-1">
        <View class="gap-3.5 pr-1">
          <If when={props.needsYou().length > 0}>
            <View class="gap-1.5">
              <Text class="text-[11px] font-semibold uppercase tracking-wide text-amber-600 px-1">
                ● {t('needsYou')} ({props.needsYou().length})
              </Text>
              <Each of={props.needsYou()}>
                {(item) => (
                  <View
                    role="button"
                    onPress={() => props.onSelectSession(item().deviceId, item().session.sessionId)}
                    class={
                      props.activePane() === 'chat' && props.activeSessionId() === item().session.sessionId
                        ? 'rounded-lg border border-amber-500 bg-amber-500/15 px-2.5 py-2'
                        : 'rounded-lg border border-amber-500/40 bg-amber-500/5 px-2.5 py-2'
                    }
                  >
                    <Text class="text-xs font-medium text-foreground">
                      {item().kind === 'choice' ? '★ ' : '⚡ '}
                      {item().session.title || item().session.cwd}
                    </Text>
                    <Text class="text-[11px] text-muted-foreground">{item().deviceName}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <View class="gap-2">
            <View class="flex-row justify-between items-center px-1">
              <Text class="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t('devices')} ({visibleDevices().length})
              </Text>
              <If when={hiddenOfflineCount() > 0}>
                <View role="button" onPress={() => showStaleOffline.set(!showStaleOffline())}>
                  <Text class="text-[10px] text-muted-foreground underline">
                    {showStaleOffline() ? 'Hide offline' : `+${hiddenOfflineCount()} offline`}
                  </Text>
                </View>
              </If>
            </View>
            <If when={visibleDevices().length === 0}>
              <Text class="text-xs text-muted-foreground px-1">{t('noDevices')}</Text>
            </If>
            <Each of={visibleDevices()}>
              {(dev) => (
                <View class="gap-1">
                  <View class="flex-row justify-between items-center px-1.5 py-0.5">
                    <View class="flex-row items-center gap-1.5">
                      <Text class={dev().online ? 'text-[10px] text-emerald-500' : 'text-[10px] text-muted-foreground'}>
                        {dev().online ? '●' : '○'}
                      </Text>
                      <Text class="text-xs font-semibold text-foreground">{dev().name}</Text>
                    </View>
                    <Text class="text-[11px] text-muted-foreground">{dev().sessions.length}</Text>
                  </View>
                  <Each of={dev().sessions}>
                    {(sess) => (
                      <View
                        role="button"
                        onPress={() => props.onSelectSession(dev().id, sess().sessionId)}
                        class={
                          props.activePane() === 'chat' && props.activeSessionId() === sess().sessionId
                            ? 'rounded-lg border border-border bg-background px-2.5 py-1.5 gap-0.5'
                            : 'rounded-lg px-2.5 py-1.5 gap-0.5'
                        }
                      >
                        <Text class="text-xs font-medium text-foreground">{sess().title || sess().cwd}</Text>
                        <Text class="text-[11px] text-muted-foreground">
                          {sess().harness ?? 'claude'} · {sess().status}
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        </View>
      </Scroll>

      {/* Bottom utility links */}
      <View class="border-t border-border pt-2 gap-1">
        {(
          [
            ['fleet', '◈', t('tabFleet')],
            ['usage', '◔', t('tabUsage')],
            ['screen', '▣', t('tabScreen')],
            ['access', '⚿', t('tabAccess')],
          ] as const
        ).map(([paneKey, icon, label]) => (
          <View
            role="button"
            onPress={() => props.onSelectPane(paneKey)}
            class={
              props.activePane() === paneKey
                ? 'flex-row items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-1.5'
                : 'flex-row items-center gap-2 rounded-lg px-2.5 py-1.5'
            }
          >
            <Text class="text-xs text-muted-foreground">{icon}</Text>
            <Text class="text-xs font-medium text-foreground">{label}</Text>
          </View>
        ))}
        <View role="button" onPress={props.onSignOut} class="rounded-lg px-2.5 py-1.5">
          <Text class="text-xs text-muted-foreground">{t('signOut')}</Text>
        </View>
      </View>
    </View>
  );
}
