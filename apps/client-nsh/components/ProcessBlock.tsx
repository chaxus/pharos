/**
 * Process group card (with second-level expandable tool outputs & DiffView),
 * Changed Files summary card, and per-turn metrics footer.
 */
import { Clipboard, signal, Text, View } from 'nsh';
import { DiffView } from 'nsh/base';
import { locale, t } from '../lib/i18n';
import {
  formatTurnMetrics,
  summarizeProcess,
  type ChangedFile,
  type ProcessStep,
  type TurnMetrics,
} from '../lib/turns';

function stepIcon(step: ProcessStep): string {
  if (step.state === 'running') return '◌';
  if (step.state === 'error') return '✕';
  return step.kind === 'thinking' ? '·' : '✓';
}

export interface ProcessBlockProps {
  id: string;
  steps: { (): ProcessStep[] };
  active: { (): boolean };
  open: { (): boolean };
  onToggle: () => void;
}

export function ProcessBlock(props: ProcessBlockProps) {
  const expandedStep = signal<Record<string, boolean>>({});
  const revealedStep = signal<Record<string, boolean>>({});

  const toggleStep = (stepId: string) => {
    expandedStep.update((m) => ({ ...m, [stepId]: !m[stepId] }));
  };

  const toggleReveal = (stepId: string) => {
    revealedStep.update((m) => ({ ...m, [stepId]: !m[stepId] }));
  };

  return (
    <View class="rounded-(--radius) border border-border/70 bg-muted/20 px-3 py-2 gap-1.5">
      <View role="button" onPress={props.onToggle} class="flex-row justify-between items-center">
        <Text class="text-xs font-medium text-muted-foreground">
          {`${props.open() ? '▾' : '▸'} ${summarizeProcess(props.steps(), props.active(), locale() === 'zh')}`}
        </Text>
      </View>

      <If when={props.open()}>
        <View class="gap-1.5 pt-1 border-t border-border/50">
          <Each of={props.steps()}>
            {(step) => (
              <View class="gap-1">
                <View
                  role="button"
                  onPress={() => {
                    if (step().kind === 'tool' && (step().output || step().patch)) toggleStep(step().id);
                  }}
                  class="flex-row justify-between items-center"
                >
                  <Text class="text-xs font-mono text-muted-foreground flex-1">
                    {stepIcon(step())} {step().label}
                    {step().kind === 'tool' && step().detail ? ` · ${step().detail}` : ''}
                  </Text>
                  <If when={step().kind === 'tool' && Boolean(step().output || step().patch)}>
                    <Text class="text-xs text-muted-foreground pl-2">{expandedStep()[step().id] ? '▾' : '▸'}</Text>
                  </If>
                </View>

                <If when={step().kind === 'thinking' && Boolean(step().detail)}>
                  <Text class="text-xs text-muted-foreground pl-3">{(step().detail ?? '').trim().slice(0, 500)}</Text>
                </If>

                <If when={step().kind === 'tool' && Boolean(expandedStep()[step().id])}>
                  <View class="pl-3 pt-0.5 gap-1">
                    <If when={Boolean(step().patch)}>
                      <View class="rounded-(--radius) border border-border overflow-hidden">
                        <DiffView patch={step().patch ?? ''} layout="unified" />
                      </View>
                    </If>
                    <If when={!step().patch && Boolean(step().output)}>
                      <View class="rounded-(--radius) border border-border bg-background px-2.5 py-1.5 gap-1">
                        <If when={(step().maskedCount ?? 0) > 0}>
                          <View class="flex-row justify-end">
                            <View
                              role="button"
                              onPress={() => toggleReveal(step().id)}
                              class="rounded-(--radius) border border-amber-500/60 px-2 py-0.5"
                            >
                              <Text class="text-xs text-amber-600">
                                {revealedStep()[step().id]
                                  ? t('hideSecrets')
                                  : `${t('revealSecrets')} (${step().maskedCount ?? 0})`}
                              </Text>
                            </View>
                          </View>
                        </If>
                        <Text class="text-xs font-mono text-foreground">
                          {(revealedStep()[step().id]
                            ? (step().output ?? '')
                            : (step().maskedOutput ?? step().output ?? '')
                          ).slice(0, 1400)}
                        </Text>
                      </View>
                    </If>
                  </View>
                </If>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

export function ChangedFilesCard(props: { files: { (): ChangedFile[] } }) {
  const openedFile = signal<Record<string, boolean>>({});
  const copiedPath = signal('');

  const toggleFile = (path: string) => {
    openedFile.update((m) => ({ ...m, [path]: !m[path] }));
  };

  const copyPath = (path: string) => {
    void Clipboard.writeText(path).catch(() => {});
    copiedPath.set(path);
    setTimeout(() => {
      if (copiedPath() === path) copiedPath.set('');
    }, 1500);
  };

  return (
    <View class="rounded-(--radius) border border-border bg-background p-3 gap-2">
      <Text class="text-xs font-semibold text-foreground">
        {t('changedFiles')} ({props.files().length})
      </Text>
      <View class="gap-1.5">
        <Each of={props.files()}>
          {(file) => (
            <View class="gap-1">
              <View class="flex-row justify-between items-center rounded-(--radius) border border-border/70 px-2.5 py-1.5 gap-2">
                <View
                  role="button"
                  onPress={() => {
                    if (file().patch || file().output) toggleFile(file().path);
                  }}
                  class="flex-1 flex-row justify-between items-center"
                >
                  <Text class="text-xs font-mono text-foreground flex-1">{file().path}</Text>
                  <Text class="text-xs text-muted-foreground pl-2">
                    {file().action}
                    {file().patch || file().output ? (openedFile()[file().path] ? ' ▾' : ' ▸') : ''}
                  </Text>
                </View>
                <View
                  role="button"
                  onPress={() => copyPath(file().path)}
                  class="rounded-(--radius) border border-border px-2 py-0.5"
                >
                  <Text class="text-xs text-muted-foreground">
                    {copiedPath() === file().path ? t('copied') : t('copyPath')}
                  </Text>
                </View>
              </View>
              <If when={Boolean(openedFile()[file().path])}>
                <If when={Boolean(file().patch)}>
                  <View class="rounded-(--radius) border border-border overflow-hidden">
                    <DiffView patch={file().patch ?? ''} layout="unified" />
                  </View>
                </If>
                <If when={!file().patch && Boolean(file().output)}>
                  <View class="rounded-(--radius) border border-border bg-muted/20 px-2.5 py-1.5">
                    <Text class="text-xs font-mono text-foreground">{(file().output ?? '').slice(0, 1200)}</Text>
                  </View>
                </If>
              </If>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

export function TurnMetricsRow(props: { metrics: { (): TurnMetrics } }) {
  return (
    <View class="px-1">
      <Text class="text-xs text-muted-foreground">{formatTurnMetrics(props.metrics())}</Text>
    </View>
  );
}
