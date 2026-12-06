/**
 * Pharos — multi-platform IM-first console (Web / iOS / Android / macOS / Windows / Linux)
 * built with longbridge/nsh.
 *
 * Pure layout shell; all state, transport, reconnect and deep-link logic lives in lib/app-store.ts.
 */
import { mount, Scroll, Text, View } from 'nsh';
import { AccessPanel } from './components/AccessPanel';
import { FleetPanel } from './components/FleetPanel';
import { LoginPanel } from './components/LoginPanel';
import { NeedsYouPanel } from './components/NeedsYouPanel';
import { QuickChatBar } from './components/QuickChatBar';
import { ScreenPanel } from './components/ScreenPanel';
import { SessionView } from './components/SessionView';
import { Sidebar } from './components/Sidebar';
import { UsageLogsPanel } from './components/UsageLogsPanel';
import { WorkspaceDrawer } from './components/WorkspaceDrawer';
import { createAppStore } from './lib/app-store';
import { locale, t } from './lib/i18n';

function App() {
  const s = createAppStore();

  return (
    <View
      onLayout={(e) => {
        if (e.bounds.size.width > 0) s.viewportWidth.set(e.bounds.size.width);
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
        <View class="flex-1 px-4 pt-4 gap-3">
          <View class="flex-row justify-between items-center">
            <View>
              <Text class="text-xl font-semibold text-foreground">Pharos</Text>
              <Text class="text-xs text-muted-foreground">
                {t('subtitle')} · {s.connState()}
              </Text>
            </View>
            <View role="button" onPress={s.switchLang} class="rounded-(--radius) border border-border px-2.5 py-1.5">
              <Text class="text-xs text-foreground">{locale() === 'zh' ? 'EN' : '中文'}</Text>
            </View>
          </View>
          <If when={s.statusError() !== ''}>
            <View class="rounded-(--radius) border border-red-500/50 bg-red-500/10 px-3 py-2">
              <Text class="text-xs text-red-500">{s.statusError()}</Text>
            </View>
          </If>
          <LoginPanel
            origin={s.origin}
            accessKey={s.accessKey}
            authConfig={s.authConfig}
            onSignIn={() => void s.signIn()}
            onStartSso={s.startSso}
          />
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
              </If>

              <If when={s.statusError() !== ''}>
                <View class="rounded-(--radius) border border-red-500/50 bg-red-500/10 px-3 py-2">
                  <Text class="text-xs text-red-500">{s.statusError()}</Text>
                </View>
              </If>

              <If when={s.activePane() === 'chat' && s.activeRef() !== null}>
                <SessionView
                  deviceName={s.activeDevice()?.name ?? s.activeRef()!.deviceId}
                  session={s.activeSession}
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
                <Scroll class="flex-1">
                  <View class="gap-4 pb-4">
                    <NeedsYouPanel
                      items={s.needsYou}
                      onOpenSession={s.openSession}
                      onDecidePermission={s.decidePermission}
                      onAnswerChoice={s.answerChoice}
                      onIgnoreChoice={s.ignoreChoice}
                    />
                    <View class="pt-8 px-2 gap-1.5">
                      <Text class="text-lg font-semibold text-foreground">{t('welcomeTitle')}</Text>
                      <Text class="text-sm text-muted-foreground">{t('welcomeSubtitle')}</Text>
                    </View>
                  </View>
                </Scroll>
                <QuickChatBar devices={s.devices} onDispatch={s.dispatchChat} />
              </If>

              <If when={s.activePane() === 'fleet'}>
                <Scroll class="flex-1">
                  <FleetPanel devices={s.devices} requestDevice={s.requestDevice} />
                </Scroll>
              </If>

              <If when={s.activePane() === 'usage'}>
                <Scroll class="flex-1">
                  <UsageLogsPanel devices={s.devices} requestDevice={s.requestDevice} />
                </Scroll>
              </If>

              <If when={s.activePane() === 'screen'}>
                <Scroll class="flex-1">
                  <ScreenPanel relayOrigin={s.origin} />
                </Scroll>
              </If>

              <If when={s.activePane() === 'access'}>
                <Scroll class="flex-1">
                  <AccessPanel origin={s.origin} sessionToken={s.sessionToken} userId={s.userId} isOwner={s.isOwner} />
                </Scroll>
              </If>
            </View>
          </If>

          <If when={!s.isCompact() && s.filesOpen() && s.activePane() === 'chat' && s.activeRef() !== null}>
            <WorkspaceDrawer
              deviceId={() => s.activeRef()?.deviceId ?? null}
              rootDir={() => s.activeSession()?.cwd || s.activeDevice()?.projects[0] || ''}
              requestDevice={s.requestDevice}
              onEntriesLoaded={(names) => s.workspaceFiles.set(names)}
              onInsertMention={(name) => s.pendingMention.set(name)}
              onClose={() => s.filesOpen.set(false)}
            />
          </If>
        </View>
      </If>
    </View>
  );
}

mount(App);
