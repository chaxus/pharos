/**
 * Pharos — multi-platform IM-first console (Web / iOS / Android / macOS / Windows / Linux)
 * built with longbridge/nsh.
 *
 * Pure layout shell; all state, transport, reconnect and deep-link logic lives in lib/app-store.ts.
 */
import { mount, Scroll, signal, Text, View } from 'nsh';
import { AccessPanel } from './components/AccessPanel';
import { CommandPalette } from './components/CommandPalette';
import { FleetPanel } from './components/FleetPanel';
import { InspectorDrawer, type InspectorTab } from './components/InspectorDrawer';
import { LoginPanel } from './components/LoginPanel';
import { NeedsYouPanel } from './components/NeedsYouPanel';
import { QuickChatBar } from './components/QuickChatBar';
import { ScreenPanel } from './components/ScreenPanel';
import { SessionView } from './components/SessionView';
import { Sidebar } from './components/Sidebar';
import { UsageLogsPanel } from './components/UsageLogsPanel';
import { createAppStore } from './lib/app-store';
import { locale, t } from './lib/i18n';

function App() {
  const s = createAppStore();
  const starterPrompt = signal('');
  const paletteOpen = signal(false);
  const inspectorTab = signal<InspectorTab>('changes');
  const onlineDevices = () => s.devices().filter((d) => d.online);

  return (
    <View
      onLayout={(e) => {
        if (e.bounds.size.width > 0) s.viewportWidth.set(e.bounds.size.width);
      }}
      onKeyDown={(e) => {
        if ((e.modifiers.platform || e.modifiers.control) && e.key.toLowerCase() === 'k') {
          paletteOpen.set(!paletteOpen());
        } else if (e.key === 'Escape' && paletteOpen()) {
          paletteOpen.set(false);
        }
      }}
      class="flex-1 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] bg-background"
    >
      {/* Initial session probe splash (prevents flashing login form when already signed in) */}
      <If when={s.booting() && s.connState() !== 'connected'}>
        <View class="flex-1 items-center justify-center gap-2 p-6">
          <Text class="text-lg font-semibold text-foreground">Pharos</Text>
          <Text class="text-xs text-muted-foreground">{t('subtitle')} · …</Text>
        </View>
      </If>

      {/* Login view */}
      <If when={!s.booting() && s.connState() !== 'connected'}>
        <View class="flex-1 px-4 py-4">
          <View class="flex-row justify-end">
            <View role="button" onPress={s.switchLang} class="rounded-(--radius) border border-border px-2.5 py-1">
              <Text class="text-xs text-muted-foreground">{locale() === 'zh' ? 'EN' : '中文'}</Text>
            </View>
          </View>
          <View class="flex-1 items-center justify-center pb-12">
            <LoginPanel
              origin={s.origin}
              accessKey={s.accessKey}
              authConfig={s.authConfig}
              isSameOriginWeb={s.isSameOriginWeb}
              error={s.statusError}
              busy={() => s.connState() === 'connecting'}
              onSignIn={() => void s.signIn()}
              onStartSso={s.startSso}
            />
          </View>
        </View>
      </If>

      {/* Noop-style split IM workspace (collapses to drawer on narrow mobile screens) */}
      <If when={s.connState() === 'connected'}>
        <View class="flex-1 flex-row">
          <If when={!s.isCompact() || s.drawerOpen()}>
            <Sidebar
              connState={s.connState}
              devices={s.devices}
              needsYou={s.needsYou}
              activePane={s.activePane}
              activeSessionId={() => s.activeRef()?.sessionId ?? null}
              onNewChat={() => {
                s.drawerOpen.set(false);
                s.activePane.set('chat');
                s.activeRef.set(null);
              }}
              onOpenPalette={() => paletteOpen.set(true)}
              onSelectSession={s.openSession}
              onSelectPane={(pane) => {
                s.drawerOpen.set(false);
                s.activePane.set(pane);
              }}
              onToggleLang={s.switchLang}
              onSignOut={s.signOut}
            />
          </If>

          <If when={!s.isCompact() || !s.drawerOpen()}>
            <View class="flex-1 flex-col p-4 gap-3">
              <If when={s.isCompact()}>
                <View class="flex-row justify-between items-center pb-1 border-b border-border">
                  <View
                    role="button"
                    onPress={() => s.drawerOpen.set(true)}
                    class="rounded-(--radius) border border-border px-2.5 py-1"
                  >
                    <Text class="text-xs font-medium text-foreground">{t('menu')}</Text>
                  </View>
                  <Text class="text-sm font-semibold text-foreground">Pharos</Text>
                  <View class="flex-row items-center gap-1.5">
                    <If when={s.needsYou().length > 0}>
                      <View
                        role="button"
                        onPress={() => {
                          const first = s.needsYou()[0];
                          if (first) s.openSession(first.deviceId, first.session.sessionId);
                        }}
                        class="rounded-full bg-amber-500/20 border border-amber-500/60 px-2 py-0.5"
                      >
                        <Text class="text-xs font-semibold text-amber-600">⚡ {s.needsYou().length}</Text>
                      </View>
                    </If>
                    <View
                      role="button"
                      onPress={() => {
                        s.activePane.set('chat');
                        s.activeRef.set(null);
                      }}
                      class="rounded-(--radius) bg-primary px-2.5 py-1"
                    >
                      <Text class="text-xs font-medium text-primary-foreground">{t('newChat')}</Text>
                    </View>
                  </View>
                </View>
              </If>

              <If when={s.statusError() !== ''}>
                <View class="rounded-(--radius) border border-red-500/50 bg-red-500/10 px-3 py-2">
                  <Text class="text-xs text-red-500">{s.statusError()}</Text>
                </View>
              </If>

              <If when={s.activePane() === 'chat' && s.activeRef() !== null}>
                <SessionView
                  deviceId={() => s.activeRef()?.deviceId ?? null}
                  deviceName={s.activeDevice()?.name ?? s.activeRef()!.deviceId}
                  session={s.activeSession}
                  requestDevice={s.requestDevice}
                  events={s.feed}
                  pendingPermission={s.pendingPermission}
                  pendingChoice={s.pendingChoice}
                  workspaceFiles={s.workspaceFiles}
                  externalMention={s.pendingMention}
                  onClearExternalMention={() => s.pendingMention.set('')}
                  showFilesButton={() => !s.isCompact()}
                  filesOpen={s.filesOpen}
                  onToggleFiles={() => s.filesOpen.set(!s.filesOpen())}
                  onStop={s.stopActive}
                  onSend={s.sendToActive}
                  onDecidePermission={(requestId, allow) => {
                    const ref = s.activeRef();
                    if (ref) s.decidePermission(ref.deviceId, ref.sessionId, requestId, allow);
                  }}
                  onAnswerChoice={(choiceId, answer) => {
                    const ref = s.activeRef();
                    if (ref) s.answerChoice(ref.deviceId, ref.sessionId, choiceId, answer);
                  }}
                  onIgnoreChoice={(choiceId) => {
                    const ref = s.activeRef();
                    if (ref) s.ignoreChoice(ref.deviceId, ref.sessionId, choiceId);
                  }}
                />
              </If>

              <If when={s.activePane() === 'chat' && s.activeRef() === null}>
                <View class="flex-1 w-full max-w-3xl mx-auto flex-col justify-between gap-4">
                  <Scroll class="flex-1">
                    <View class="gap-5 pb-4">
                      <NeedsYouPanel
                        items={s.needsYou}
                        onOpenSession={s.openSession}
                        onDecidePermission={s.decidePermission}
                        onAnswerChoice={s.answerChoice}
                        onIgnoreChoice={s.ignoreChoice}
                      />

                      <View class="pt-10 px-1 gap-4">
                        <View class="gap-1.5">
                          <Text class="text-2xl font-semibold tracking-tight text-foreground">{t('welcomeTitle')}</Text>
                          <Text class="text-sm text-muted-foreground">{t('welcomeSubtitle')}</Text>
                        </View>

                        <If when={onlineDevices().length > 0}>
                          <View class="flex-row flex-wrap gap-2 items-center">
                            <Text class="text-xs font-medium text-muted-foreground">{t('onlineMachines')}:</Text>
                            <Each of={onlineDevices()}>
                              {(dev) => (
                                <View class="flex-row items-center gap-1.5 rounded-full border border-border bg-muted/30 px-2.5 py-1">
                                  <Text class="text-[10px] text-emerald-500">●</Text>
                                  <Text class="text-xs font-medium text-foreground">{dev().name}</Text>
                                  <Text class="text-[11px] text-muted-foreground">
                                    · {dev().harnesses?.length || 1} agents
                                  </Text>
                                </View>
                              )}
                            </Each>
                          </View>

                          <View class="flex-row flex-wrap gap-2 pt-1">
                            {([t('starterReview'), t('starterTests'), t('starterExplain')] as const).map((prompt) => (
                              <View
                                role="button"
                                onPress={() => starterPrompt.set(prompt)}
                                class="rounded-lg border border-border bg-background px-3 py-2"
                              >
                                <Text class="text-xs text-foreground">{prompt}</Text>
                              </View>
                            ))}
                          </View>
                        </If>
                      </View>
                    </View>
                  </Scroll>
                  <QuickChatBar
                    devices={s.devices}
                    externalPrompt={starterPrompt}
                    onClearExternalPrompt={() => starterPrompt.set('')}
                    onDispatch={s.dispatchChat}
                  />
                </View>
              </If>

              <If when={s.activePane() === 'fleet'}>
                <Scroll class="flex-1">
                  <View class="w-full max-w-4xl mx-auto pb-6">
                    <FleetPanel devices={s.devices} requestDevice={s.requestDevice} />
                  </View>
                </Scroll>
              </If>

              <If when={s.activePane() === 'usage'}>
                <Scroll class="flex-1">
                  <View class="w-full max-w-4xl mx-auto pb-6">
                    <UsageLogsPanel devices={s.devices} requestDevice={s.requestDevice} />
                  </View>
                </Scroll>
              </If>

              <If when={s.activePane() === 'screen'}>
                <Scroll class="flex-1">
                  <View class="w-full max-w-4xl mx-auto pb-6">
                    <ScreenPanel relayOrigin={s.origin} devices={s.devices} requestDevice={s.requestDevice} />
                  </View>
                </Scroll>
              </If>

              <If when={s.activePane() === 'access'}>
                <Scroll class="flex-1">
                  <View class="w-full max-w-4xl mx-auto pb-6">
                    <AccessPanel
                      origin={s.origin}
                      sessionToken={s.sessionToken}
                      userId={s.userId}
                      isOwner={s.isOwner}
                      e2eKey={s.e2eKey}
                      onSaveE2eKey={s.saveE2eKey}
                    />
                  </View>
                </Scroll>
              </If>
            </View>
          </If>

          <If when={!s.isCompact() && s.filesOpen() && s.activePane() === 'chat' && s.activeRef() !== null}>
            <InspectorDrawer
              deviceId={() => s.activeRef()?.deviceId ?? null}
              session={s.activeSession}
              rootDir={() => s.activeSession()?.cwd || s.activeDevice()?.projects[0] || ''}
              events={s.feed}
              activeTab={inspectorTab}
              requestDevice={s.requestDevice}
              onEntriesLoaded={(names) => s.workspaceFiles.set(names)}
              onInsertMention={(name) => s.pendingMention.set(name)}
              onSendAction={s.sendToActive}
              onClose={() => s.filesOpen.set(false)}
            />
          </If>
        </View>
      </If>

      <CommandPalette
        open={paletteOpen}
        devices={s.devices}
        onClose={() => paletteOpen.set(false)}
        onNewChat={() => {
          s.activePane.set('chat');
          s.activeRef.set(null);
        }}
        onSelectPane={(pane) => s.activePane.set(pane)}
        onSelectSession={s.openSession}
      />
    </View>
  );
}

mount(App);
