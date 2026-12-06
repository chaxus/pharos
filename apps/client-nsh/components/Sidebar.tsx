/**
 * Noop-style left navigation rail: brand, "+ New Chat", Needs You badge list,
 * devices & sessions list, and bottom utility tabs (Fleet / Usage / Screen).
 */
import { Scroll, Text, View } from 'nsh';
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
  return (
    <View class="w-64 border-r border-border bg-background flex-col justify-between p-3 gap-3">
      {/* Brand + New Chat */}
      <View class="gap-2">
        <View class="flex-row justify-between items-center">
          <View>
            <Text class="text-base font-semibold text-foreground">Pharos</Text>
            <Text class="text-xs text-muted-foreground">{props.connState()}</Text>
          </View>
          <View role="button" onPress={props.onToggleLang} class="rounded-(--radius) border border-border px-2 py-1">
            <Text class="text-xs text-foreground">{locale() === 'zh' ? 'EN' : '中文'}</Text>
          </View>
        </View>

        <View role="button" onPress={props.onNewChat} class="rounded-(--radius) bg-primary px-3 py-2 items-center">
          <Text class="text-xs font-medium text-primary-foreground">{t('newChat')}</Text>
        </View>
      </View>

      {/* Scrollable Needs You + Devices & Sessions */}
      <Scroll class="flex-1">
        <View class="gap-3 pr-1">
          <If when={props.needsYou().length > 0}>
            <View class="gap-1">
              <Text class="text-xs font-semibold text-amber-600">
                ● {t('needsYou')} ({props.needsYou().length})
              </Text>
              <Each of={props.needsYou()}>
                {(item) => (
                  <View
                    role="button"
                    onPress={() => props.onSelectSession(item().deviceId, item().session.sessionId)}
                    class={
                      props.activePane() === 'chat' && props.activeSessionId() === item().session.sessionId
                        ? 'rounded-(--radius) border border-amber-500 bg-amber-500/15 px-2.5 py-1.5'
                        : 'rounded-(--radius) border border-amber-500/50 bg-amber-500/5 px-2.5 py-1.5'
                    }
                  >
                    <Text class="text-xs font-medium text-foreground">
                      {item().kind === 'choice' ? '★ ' : '⚡ '}
                      {item().session.title || item().session.cwd}
                    </Text>
                    <Text class="text-xs text-muted-foreground">{item().deviceName}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>

          <View class="gap-2">
            <Text class="text-xs font-medium text-muted-foreground">
              {t('devices')} ({props.devices().length})
            </Text>
            <If when={props.devices().length === 0}>
              <Text class="text-xs text-muted-foreground">{t('noDevices')}</Text>
            </If>
            <Each of={props.devices()}>
              {(dev) => (
                <View class="gap-1">
                  <View class="flex-row justify-between items-center px-1">
                    <Text class="text-xs font-semibold text-foreground">
                      {dev().online ? '● ' : '○ '}
                      {dev().name}
                    </Text>
                    <Text class="text-xs text-muted-foreground">{dev().sessions.length}</Text>
                  </View>
                  <Each of={dev().sessions}>
                    {(sess) => (
                      <View
                        role="button"
                        onPress={() => props.onSelectSession(dev().id, sess().sessionId)}
                        class={
                          props.activePane() === 'chat' && props.activeSessionId() === sess().sessionId
                            ? 'rounded-(--radius) bg-primary/15 px-2.5 py-1.5 gap-0.5'
                            : 'rounded-(--radius) px-2.5 py-1.5 gap-0.5'
                        }
                      >
                        <Text class="text-xs font-medium text-foreground">{sess().title || sess().cwd}</Text>
                        <Text class="text-xs text-muted-foreground">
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
            ['fleet', t('tabFleet')],
            ['usage', t('tabUsage')],
            ['screen', t('tabScreen')],
            ['access', t('tabAccess')],
          ] as const
        ).map(([paneKey, label]) => (
          <View
            role="button"
            onPress={() => props.onSelectPane(paneKey)}
            class={
              props.activePane() === paneKey
                ? 'rounded-(--radius) bg-primary/15 px-2.5 py-1.5'
                : 'rounded-(--radius) px-2.5 py-1.5'
            }
          >
            <Text class="text-xs font-medium text-foreground">{label}</Text>
          </View>
        ))}
        <View role="button" onPress={props.onSignOut} class="rounded-(--radius) px-2.5 py-1.5">
          <Text class="text-xs text-muted-foreground">{t('signOut')}</Text>
        </View>
      </View>
    </View>
  );
}
