/**
 * Noop-style "Needs You" inbox: surfaces every waiting decision card or tool approval
 * across all devices at the top of the dashboard with inline one-tap actions.
 */
import { Text, View } from 'nsh';
import { isRecommendedOption, type NeedsYouItem } from '../lib/control';

export interface NeedsYouPanelProps {
  items: { (): NeedsYouItem[] };
  onOpenSession: (deviceId: string, sessionId: string) => void;
  onDecidePermission: (deviceId: string, sessionId: string, requestId: string, allow: boolean) => void;
  onAnswerChoice: (deviceId: string, sessionId: string, choiceId: string, answer: string) => void;
  onIgnoreChoice: (deviceId: string, sessionId: string, choiceId: string) => void;
}

export function NeedsYouPanel(props: NeedsYouPanelProps) {
  return (
    <If when={props.items().length > 0}>
      <View class="rounded-(--radius) border-2 border-amber-500/70 bg-amber-500/10 p-3 gap-2">
        <View class="flex-row justify-between items-center">
          <Text class="text-sm font-semibold text-foreground">Needs you ({props.items().length})</Text>
          <Text class="text-xs text-muted-foreground">Tap to decide inline</Text>
        </View>
        <Each of={props.items()}>
          {(item) => {
            const current = item();
            return (
              <View class="rounded-(--radius) border border-border bg-background p-3 gap-2">
                <View
                  role="button"
                  onPress={() => props.onOpenSession(current.deviceId, current.session.sessionId)}
                  class="flex-row justify-between items-center"
                >
                  <Text class="text-sm font-medium text-foreground">
                    {current.deviceName} · {current.session.title || current.session.cwd}
                  </Text>
                  <Text class="text-xs text-muted-foreground">Open →</Text>
                </View>

                <If when={current.kind === 'permission' && current.permission !== undefined}>
                  <View class="gap-2">
                    <Text class="text-xs font-semibold text-foreground">Approve {current.permission?.tool}?</Text>
                    <Text class="text-xs font-mono text-muted-foreground">{current.permission?.summary}</Text>
                    <View class="flex-row gap-2 justify-end">
                      <View
                        role="button"
                        onPress={() =>
                          props.onDecidePermission(
                            current.deviceId,
                            current.session.sessionId,
                            current.permission!.requestId,
                            false,
                          )
                        }
                        class="rounded-(--radius) border border-border px-3 py-1.5"
                      >
                        <Text class="text-xs font-medium text-foreground">Deny</Text>
                      </View>
                      <View
                        role="button"
                        onPress={() =>
                          props.onDecidePermission(
                            current.deviceId,
                            current.session.sessionId,
                            current.permission!.requestId,
                            true,
                          )
                        }
                        class="rounded-(--radius) bg-primary px-3 py-1.5"
                      >
                        <Text class="text-xs font-medium text-primary-foreground">Allow</Text>
                      </View>
                    </View>
                  </View>
                </If>

                <If when={current.kind === 'choice' && current.choice !== undefined}>
                  <View class="gap-2">
                    <Text class="text-sm font-semibold text-foreground">{current.choice?.question}</Text>
                    <If when={Boolean(current.choice?.summary)}>
                      <Text class="text-xs text-muted-foreground">{current.choice?.summary}</Text>
                    </If>
                    <View class="gap-1.5">
                      <Each of={current.choice?.options ?? []}>
                        {(opt) => {
                          const label = opt();
                          const rec = isRecommendedOption(label, current.choice?.recommendation);
                          return (
                            <View
                              role="button"
                              onPress={() =>
                                props.onAnswerChoice(
                                  current.deviceId,
                                  current.session.sessionId,
                                  current.choice!.choiceId,
                                  label,
                                )
                              }
                              class={
                                rec
                                  ? 'rounded-(--radius) bg-primary px-3 py-2'
                                  : 'rounded-(--radius) border border-border px-3 py-2'
                              }
                            >
                              <Text
                                class={
                                  rec
                                    ? 'text-xs font-medium text-primary-foreground'
                                    : 'text-xs font-medium text-foreground'
                                }
                              >
                                {rec ? `★ ${label}` : label}
                              </Text>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                    <View class="flex-row justify-end">
                      <View
                        role="button"
                        onPress={() =>
                          props.onIgnoreChoice(current.deviceId, current.session.sessionId, current.choice!.choiceId)
                        }
                        class="px-2 py-1"
                      >
                        <Text class="text-xs text-muted-foreground">Let it decide</Text>
                      </View>
                    </View>
                  </View>
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}
