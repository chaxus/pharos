/**
 * Collapsible Task Plan progress strip (inspired by deepseek-harness `ui-plan`).
 */
import { signal, Text, View } from 'nsh';
import { t } from '../lib/i18n';

export interface PlanEntry {
  title: string;
  status: string;
}

export function PlanBar(props: { entries: { (): PlanEntry[] } }) {
  const expanded = signal(false);

  const summaryText = (): string => {
    const list = props.entries();
    const done = list.filter((e) => e.status === 'completed').length;
    const active = list.find((e) => e.status === 'in_progress');
    const head = `${t('planProgress')} ${done}/${list.length}`;
    return active ? `${head} · ${active.title}` : head;
  };

  return (
    <If when={props.entries().length > 0}>
      <View class="rounded-(--radius) border border-border bg-muted/20 px-3 py-2 gap-1.5">
        <View role="button" onPress={() => expanded.set(!expanded())} class="flex-row justify-between items-center">
          <Text class="text-xs font-medium text-foreground">
            {expanded() ? '▾ ' : '▸ '}
            {summaryText()}
          </Text>
        </View>
        <If when={expanded()}>
          <View class="gap-1 pt-1 border-t border-border/50">
            <Each of={props.entries()}>
              {(item) => (
                <Text class="text-xs text-muted-foreground">
                  {item().status === 'completed' ? '✓ ' : item().status === 'in_progress' ? '◌ ' : '○ '}
                  {item().title}
                </Text>
              )}
            </Each>
          </View>
        </If>
      </View>
    </If>
  );
}
