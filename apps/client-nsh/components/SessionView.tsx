/**
 * deepseek-harness-inspired chat view:
 * - Smart scroll-pinning (auto-follows bottom while streaming; floats "Jump to bottom" when scrolled up)
 * - Inline collapsible process groups with second-level tool output & DiffView
 * - Full-width streaming Markdown via nsh/base `<TextView>`
 * - Changed files card + subtle per-turn duration/token/cache metrics
 * - Composer takeover for pending tool approvals and fleet choice cards
 */
import { Clipboard, effect, Scroll, signal, Text, View, type ScrollEvent, type ScrollRef } from 'nsh';
import { Input, TextView } from 'nsh/base';
import {
  isRecommendedOption,
  type ChoiceRequest,
  type DeviceRequest,
  type DeviceResponse,
  type PermissionRequest,
  type SessionEvent,
  type SessionSummary,
} from '../lib/control';
import { extractArtifacts } from '../lib/artifacts';
import { t } from '../lib/i18n';
import { applyTriggerSuggestion, detectInputTrigger, getTriggerSuggestions } from '../lib/input-trigger';
import { buildChatBlocks, latestPlanIn } from '../lib/turns';
import { ArtifactCard } from './ArtifactCard';
import { PlanBar } from './PlanBar';
import { ChangedFilesCard, ProcessBlock, TurnMetricsRow } from './ProcessBlock';
import { WorktreeBar } from './WorktreeBar';

const QUICK_SLASH = ['/usage', '/context', '/compact', '/model'] as const;

export interface SessionViewProps {
  deviceId?: { (): string | null };
  deviceName: string;
  session: { (): SessionSummary | null };
  requestDevice?: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
  events: { (): SessionEvent[] };
  pendingPermission: { (): PermissionRequest | null };
  pendingChoice: { (): ChoiceRequest | null };
  workspaceFiles?: { (): string[] };
  externalMention?: { (): string };
  onClearExternalMention?: () => void;
  showFilesButton?: { (): boolean };
  filesOpen?: { (): boolean };
  onToggleFiles?: () => void;
  onStop: () => void;
  onSend: (prompt: string) => void;
  onDecidePermission: (requestId: string, allow: boolean) => void;
  onAnswerChoice: (choiceId: string, answer: string) => void;
  onIgnoreChoice: (choiceId: string) => void;
}

export function SessionView(props: SessionViewProps) {
  const draft = signal('');
  const copiedBlockId = signal('');
  const toggledGroups = signal<Record<string, boolean>>({});
  const pinnedToBottom = signal(true);
  let scrollRef: ScrollRef | null = null;

  const isRunning = () => props.session()?.status === 'running';
  const blocks = () => buildChatBlocks(props.events(), isRunning());
  const changedCount = () => {
    const paths = new Set<string>();
    for (const b of blocks()) {
      if (b.kind === 'changes') for (const f of b.files) paths.add(f.path);
    }
    return paths.size;
  };
  const artifactCount = () => {
    let n = 0;
    for (const b of blocks()) {
      if (b.kind === 'assistant') n += extractArtifacts(b.markdown, b.id).length;
    }
    return n;
  };
  const inspectorLabel = () => {
    const parts: string[] = [t('filesBtn')];
    const c = changedCount();
    const a = artifactCount();
    if (c > 0) parts.push(`${c}Δ`);
    if (a > 0) parts.push(`✦${a}`);
    return parts.join(' · ');
  };
  const copyAssistant = (id: string, markdown: string) => {
    void Clipboard.writeText(markdown);
    copiedBlockId.set(id);
    setTimeout(() => {
      if (copiedBlockId() === id) copiedBlockId.set('');
    }, 1_500);
  };
  const planEntries = () => latestPlanIn(props.events());
  const activeTrigger = () => detectInputTrigger(draft());
  const triggerSuggestions = () => getTriggerSuggestions(activeTrigger(), props.workspaceFiles?.() ?? []);

  // Append `@filename` clicked in the WorkspaceDrawer into the draft composer.
  effect(() => {
    const mention = props.externalMention?.() ?? '';
    if (!mention) return;
    const cur = draft();
    const sep = cur && !cur.endsWith(' ') ? ' ' : '';
    draft.set(`${cur}${sep}@${mention} `);
    props.onClearExternalMention?.();
  });

  // Auto-follow bottom while pinned as new streaming events arrive.
  effect(() => {
    void props.events();
    if (pinnedToBottom() && scrollRef) {
      scrollRef.scrollToEnd({ animated: false });
    }
  });

  const handleScroll = (e: ScrollEvent) => {
    const distanceFromBottom = e.contentSize.height - (e.offset.y + e.size.height);
    pinnedToBottom.set(distanceFromBottom <= 64);
  };

  const jumpToBottom = () => {
    pinnedToBottom.set(true);
    scrollRef?.scrollToEnd({ animated: true });
  };

  const isGroupOpen = (id: string, active: boolean): boolean => {
    const manual = toggledGroups()[id];
    return manual !== undefined ? manual : active;
  };

  const toggleGroup = (id: string, active: boolean) => {
    const next = !isGroupOpen(id, active);
    toggledGroups.update((m) => ({ ...m, [id]: next }));
  };

  const sendDraft = () => {
    const text = draft().trim();
    if (!text) return;
    pinnedToBottom.set(true);
    props.onSend(text);
    draft.set('');
  };

  const needsTrailingSpinner = (): boolean => {
    if (!isRunning()) return false;
    const list = blocks();
    const tail = list[list.length - 1];
    return !tail || tail.kind !== 'process';
  };

  return (
    <View class="flex-1 flex-col gap-3">
      {/* Chat header */}
      <View class="flex-row justify-between items-center border-b border-border pb-2">
        <View class="flex-1 pr-2">
          <Text class="text-sm font-semibold text-foreground">{props.session()?.title || 'Chat'}</Text>
          <Text class="text-xs text-muted-foreground">
            {props.deviceName} · {props.session()?.harness ?? 'claude'} · {props.session()?.status ?? 'idle'}
          </Text>
        </View>
        <View class="flex-row gap-2">
          <If when={Boolean(props.showFilesButton?.() && props.onToggleFiles)}>
            <View
              role="button"
              onPress={() => props.onToggleFiles?.()}
              class={
                props.filesOpen?.()
                  ? 'rounded-(--radius) bg-primary/15 border border-primary px-3 py-1.5'
                  : 'rounded-(--radius) border border-border px-3 py-1.5'
              }
            >
              <Text class="text-xs font-medium text-foreground">{inspectorLabel()}</Text>
            </View>
          </If>
          <View
            role="button"
            onPress={props.onStop}
            class={
              isRunning()
                ? 'rounded-(--radius) border border-red-500/60 bg-red-500/10 px-3 py-1.5'
                : 'rounded-(--radius) border border-border px-3 py-1.5'
            }
          >
            <Text class={isRunning() ? 'text-xs font-medium text-red-500' : 'text-xs font-medium text-foreground'}>
              {t('stop')}
            </Text>
          </View>
        </View>
      </View>

      <PlanBar entries={planEntries} />

      <If when={Boolean(props.deviceId && props.requestDevice)}>
        <WorktreeBar
          deviceId={() => props.deviceId?.() ?? null}
          cwd={() => props.session()?.cwd ?? ''}
          requestDevice={props.requestDevice!}
          onSendPrompt={props.onSend}
        />
      </If>

      {/* Message stream */}
      <Scroll
        class="flex-1"
        ref={(r) => {
          scrollRef = r;
        }}
        onScroll={handleScroll}
        scrollEventThrottle={100}
      >
        <View class="gap-3 pb-4 pr-1">
          <If when={blocks().length === 0 && !isRunning()}>
            <Text class="text-xs text-muted-foreground">{t('loadingHistory')}</Text>
          </If>

          <Each of={blocks()}>
            {(block) => (
              <View>
                <If when={block().kind === 'user'}>
                  <View class="flex-row justify-end">
                    <View class="rounded-(--radius) bg-primary px-3.5 py-2 max-w-[80%]">
                      <Text class="text-sm text-primary-foreground">
                        {block().kind === 'user' ? (block() as { text: string }).text : ''}
                      </Text>
                    </View>
                  </View>
                </If>

                <If when={block().kind === 'process'}>
                  <ProcessBlock
                    id={block().id}
                    steps={() => {
                      const b = block();
                      return b.kind === 'process' ? b.steps : [];
                    }}
                    active={() => {
                      const b = block();
                      return b.kind === 'process' ? b.active : false;
                    }}
                    open={() => {
                      const b = block();
                      return b.kind === 'process' ? isGroupOpen(b.id, b.active) : false;
                    }}
                    onToggle={() => {
                      const b = block();
                      if (b.kind === 'process') toggleGroup(b.id, b.active);
                    }}
                  />
                </If>

                <If when={block().kind === 'assistant'}>
                  <View class="px-1 py-0.5 gap-1">
                    <TextView
                      markdown={block().kind === 'assistant' ? (block() as { markdown: string }).markdown : ''}
                      options={{ streaming: true }}
                      selectable
                    />
                    <View class="flex-row justify-end">
                      <View
                        role="button"
                        onPress={() => {
                          const b = block();
                          if (b.kind === 'assistant') copyAssistant(b.id, b.markdown);
                        }}
                        class="rounded-md px-2 py-0.5"
                      >
                        <Text class="text-[11px] text-muted-foreground">
                          {copiedBlockId() === block().id ? `✓ ${t('copied')}` : t('copyPath')}
                        </Text>
                      </View>
                    </View>
                    <Each
                      of={
                        block().kind === 'assistant'
                          ? extractArtifacts((block() as { markdown: string }).markdown, block().id)
                          : []
                      }
                    >
                      {(art) => <ArtifactCard artifact={art()} onSendAction={props.onSend} />}
                    </Each>
                  </View>
                </If>

                <If when={block().kind === 'changes'}>
                  <ChangedFilesCard
                    files={() => {
                      const b = block();
                      return b.kind === 'changes' ? b.files : [];
                    }}
                  />
                </If>

                <If when={block().kind === 'metrics'}>
                  <TurnMetricsRow
                    metrics={() => {
                      const b = block();
                      return b.kind === 'metrics'
                        ? b.metrics
                        : { durationMs: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheHitPct: null };
                    }}
                  />
                </If>

                <If when={block().kind === 'notice'}>
                  <View class="rounded-(--radius) border border-red-500/40 bg-red-500/10 px-3 py-2">
                    <Text class="text-xs text-red-500">
                      {block().kind === 'notice' ? (block() as { text: string }).text : ''}
                    </Text>
                  </View>
                </If>
              </View>
            )}
          </Each>

          <If when={needsTrailingSpinner()}>
            <View class="rounded-(--radius) border border-border/70 bg-muted/20 px-3 py-2">
              <Text class="text-xs text-muted-foreground">◌ {t('thinkingNow')}</Text>
            </View>
          </If>
        </View>
      </Scroll>

      {/* Jump to bottom pill when user scrolled up */}
      <If when={!pinnedToBottom()}>
        <View class="flex-row justify-center">
          <View role="button" onPress={jumpToBottom} class="rounded-full border border-border bg-background px-3 py-1">
            <Text class="text-xs text-foreground">{t('scrollToBottom')}</Text>
          </View>
        </View>
      </If>

      {/* Composer region: approval or choice card takes over the input. */}
      <View class="gap-2 pt-2 border-t border-border">
        <If when={props.pendingPermission() !== null}>
          <View class="rounded-(--radius) border-2 border-amber-500 bg-amber-500/10 p-3 gap-2">
            <Text class="text-sm font-semibold text-foreground">Approve {props.pendingPermission()?.tool}?</Text>
            <Text class="text-xs font-mono text-foreground">{props.pendingPermission()?.summary}</Text>
            <View class="flex-row gap-2 justify-end">
              <View
                role="button"
                onPress={() => props.onDecidePermission(props.pendingPermission()!.requestId, false)}
                class="rounded-(--radius) border border-border px-4 py-2"
              >
                <Text class="text-xs font-medium text-foreground">{t('deny')}</Text>
              </View>
              <View
                role="button"
                onPress={() => props.onDecidePermission(props.pendingPermission()!.requestId, true)}
                class="rounded-(--radius) bg-primary px-4 py-2"
              >
                <Text class="text-xs font-medium text-primary-foreground">{t('allow')}</Text>
              </View>
            </View>
          </View>
        </If>

        <If when={props.pendingPermission() === null && props.pendingChoice() !== null}>
          <View class="rounded-(--radius) border-2 border-amber-500 bg-amber-500/10 p-3 gap-2">
            <Text class="text-sm font-semibold text-foreground">{props.pendingChoice()?.question}</Text>
            <If when={Boolean(props.pendingChoice()?.summary)}>
              <Text class="text-xs text-muted-foreground">{props.pendingChoice()?.summary}</Text>
            </If>
            <View class="gap-1.5">
              <Each of={props.pendingChoice()?.options ?? []}>
                {(opt) => (
                  <View
                    role="button"
                    onPress={() => props.onAnswerChoice(props.pendingChoice()!.choiceId, opt())}
                    class={
                      isRecommendedOption(opt(), props.pendingChoice()?.recommendation)
                        ? 'rounded-(--radius) bg-primary px-3 py-2'
                        : 'rounded-(--radius) border border-border px-3 py-2'
                    }
                  >
                    <Text
                      class={
                        isRecommendedOption(opt(), props.pendingChoice()?.recommendation)
                          ? 'text-xs font-medium text-primary-foreground'
                          : 'text-xs font-medium text-foreground'
                      }
                    >
                      {isRecommendedOption(opt(), props.pendingChoice()?.recommendation) ? `★ ${opt()}` : opt()}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
            <View class="flex-row justify-end">
              <View
                role="button"
                onPress={() => props.onIgnoreChoice(props.pendingChoice()!.choiceId)}
                class="px-2 py-1"
              >
                <Text class="text-xs text-muted-foreground">{t('letItDecide')}</Text>
              </View>
            </View>
          </View>
        </If>

        <If when={props.pendingPermission() === null && props.pendingChoice() === null}>
          <View class="gap-2">
            {/* Dynamic `/` command & `@` file mention completion */}
            <If when={triggerSuggestions().length > 0}>
              <View class="rounded-(--radius) border border-border bg-background p-1.5 gap-1">
                <Each of={triggerSuggestions()}>
                  {(sug) => (
                    <View
                      role="button"
                      onPress={() => {
                        const trig = activeTrigger();
                        if (!trig) return;
                        if (sug().kind === 'slash') {
                          props.onSend(sug().insertText);
                          draft.set('');
                        } else {
                          draft.set(applyTriggerSuggestion(draft(), trig, sug().insertText));
                        }
                      }}
                      class="flex-row justify-between items-center rounded-(--radius) px-2.5 py-1.5"
                    >
                      <Text class="text-xs font-mono font-medium text-foreground">{sug().label}</Text>
                      <Text class="text-xs text-muted-foreground">{sug().description}</Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>

            <View class="flex-row flex-wrap gap-1.5">
              <Each of={[...QUICK_SLASH]}>
                {(cmd) => (
                  <View
                    role="button"
                    onPress={() => props.onSend(cmd())}
                    class="rounded-(--radius) border border-border px-2.5 py-1"
                  >
                    <Text class="text-xs font-mono text-muted-foreground">{cmd()}</Text>
                  </View>
                )}
              </Each>
            </View>
            <View class="flex-row gap-2 items-center">
              <Input
                class="flex-1 rounded-(--radius) border border-border px-3 py-2 text-foreground"
                value={draft()}
                onChange={(e) => draft.set(e.value)}
                onSubmit={sendDraft}
                submitBehavior="submit"
                returnKeyType="send"
                placeholder={t('followUpPlaceholder')}
              />
              <View
                role="button"
                onPress={sendDraft}
                class={
                  draft().trim()
                    ? 'rounded-(--radius) bg-primary px-4 py-2'
                    : 'rounded-(--radius) bg-primary/40 px-4 py-2'
                }
              >
                <Text class="text-sm font-medium text-primary-foreground">{t('send')}</Text>
              </View>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
