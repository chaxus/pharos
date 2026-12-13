/**
 * 3rd-pane Right Inspector (Conductor / Alma / Claude Desktop style):
 * - Changes: aggregated modified files & unified diffs + one-click Worktree PR/Merge/Clean
 * - Artifacts: dedicated side-by-side canvas for Agent-generated interactive HTML/SVG widgets
 * - Files: live workspace file tree with one-click `@file` mention insertion
 */
import { Scroll, signal, Text, View } from 'nsh';
import { extractArtifacts, type ExtractedArtifact } from '../lib/artifacts';
import type { DeviceRequest, DeviceResponse, SessionEvent, SessionSummary } from '../lib/control';
import { buildChatBlocks, type ChangedFile } from '../lib/turns';
import { ArtifactCard } from './ArtifactCard';
import { ChangedFilesCard } from './ProcessBlock';
import { WorkspaceDrawer } from './WorkspaceDrawer';
import { WorktreeBar } from './WorktreeBar';

export type InspectorTab = 'changes' | 'artifacts' | 'files';

export interface InspectorDrawerProps {
  deviceId: { (): string | null };
  session: { (): SessionSummary | null };
  rootDir: { (): string };
  events: { (): SessionEvent[] };
  activeTab?: { (): InspectorTab; set: (v: InspectorTab) => void };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
  onEntriesLoaded: (names: string[]) => void;
  onInsertMention: (name: string) => void;
  onSendAction: (prompt: string) => void;
  onClose: () => void;
}

export function InspectorDrawer(props: InspectorDrawerProps) {
  const localTab = signal<InspectorTab>('changes');
  const tab = props.activeTab ?? localTab;

  const isRunning = () => props.session()?.status === 'running';
  const blocks = () => buildChatBlocks(props.events(), isRunning());

  const changedFiles = (): ChangedFile[] => {
    const seen = new Map<string, ChangedFile>();
    for (const b of blocks()) {
      if (b.kind !== 'changes') continue;
      for (const f of b.files) seen.set(f.path, f);
    }
    return [...seen.values()];
  };

  const artifacts = (): ExtractedArtifact[] => {
    const out: ExtractedArtifact[] = [];
    for (const b of blocks()) {
      if (b.kind === 'assistant') out.push(...extractArtifacts(b.markdown, b.id));
    }
    return out;
  };

  return (
    <View class="w-96 border-l border-border bg-muted/15 flex-col">
      {/* Top tab bar */}
      <View class="flex-row items-center justify-between px-3 py-2.5 border-b border-border bg-background">
        <View class="flex-row gap-1">
          {(
            [
              ['changes', `Changes (${changedFiles().length})`],
              ['artifacts', `Artifacts (${artifacts().length})`],
              ['files', 'Files'],
            ] as const
          ).map(([key, label]) => (
            <View
              role="button"
              onPress={() => tab.set(key)}
              class={
                tab() === key
                  ? 'rounded-md bg-primary/10 border border-primary/40 px-2.5 py-1'
                  : 'rounded-md px-2.5 py-1'
              }
            >
              <Text class={tab() === key ? 'text-xs font-medium text-foreground' : 'text-xs text-muted-foreground'}>
                {label}
              </Text>
            </View>
          ))}
        </View>
        <View role="button" onPress={props.onClose} class="rounded-md px-1.5 py-0.5">
          <Text class="text-xs text-muted-foreground">✕</Text>
        </View>
      </View>

      {/* Changes Tab */}
      <If when={tab() === 'changes'}>
        <Scroll class="flex-1">
          <View class="p-3 gap-3">
            <WorktreeBar
              deviceId={props.deviceId}
              cwd={() => props.session()?.cwd ?? ''}
              requestDevice={props.requestDevice}
            />
            <If when={changedFiles().length === 0}>
              <View class="rounded-lg border border-border/60 bg-background p-4 gap-1">
                <Text class="text-xs font-medium text-foreground">No file changes yet</Text>
                <Text class="text-xs text-muted-foreground">
                  Modified files and unified diffs from this session will collect here for quick review.
                </Text>
              </View>
            </If>
            <If when={changedFiles().length > 0}>
              <ChangedFilesCard files={changedFiles} />
            </If>
          </View>
        </Scroll>
      </If>

      {/* Artifacts Tab */}
      <If when={tab() === 'artifacts'}>
        <Scroll class="flex-1">
          <View class="p-3 gap-3">
            <If when={artifacts().length === 0}>
              <View class="rounded-lg border border-border/60 bg-background p-4 gap-1">
                <Text class="text-xs font-medium text-foreground">No interactive artifacts yet</Text>
                <Text class="text-xs text-muted-foreground">
                  Ask the agent to render an interactive dashboard, table, or checklist (`artifact` / `html` / `svg`)
                  and it will appear here side-by-side.
                </Text>
              </View>
            </If>
            <Each of={artifacts()}>{(art) => <ArtifactCard artifact={art()} onSendAction={props.onSendAction} />}</Each>
          </View>
        </Scroll>
      </If>

      {/* Files Tab */}
      <If when={tab() === 'files'}>
        <View class="flex-1">
          <WorkspaceDrawer
            deviceId={props.deviceId}
            rootDir={props.rootDir}
            requestDevice={props.requestDevice}
            onEntriesLoaded={props.onEntriesLoaded}
            onInsertMention={props.onInsertMention}
            onClose={props.onClose}
          />
        </View>
      </If>
    </View>
  );
}
