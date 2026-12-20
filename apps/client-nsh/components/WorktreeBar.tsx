/**
 * One-click Git Worktree lifecycle bar (Verify / Fix with Agent / Open PR / Merge / Clean)
 * shown inside SessionView when a session runs inside an isolated `pharos/*` worktree.
 */
import { effect, signal, Text, View } from 'nsh';
import type { DeviceRequest, DeviceResponse, WorktreeInfo } from '../lib/control';

export interface WorktreeBarProps {
  deviceId: { (): string | null };
  cwd: { (): string };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
  onSendPrompt?: (text: string) => void;
}

interface VerifyVerdict {
  ok: boolean;
  command: string;
  exitCode: number;
  output: string;
  durationMs: number;
}

function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

export function WorktreeBar(props: WorktreeBarProps) {
  const info = signal<WorktreeInfo | null>(null);
  const busy = signal(false);
  const note = signal('');
  const verdict = signal<VerifyVerdict | null>(null);
  const confirmAction = signal<'merge' | 'clean' | null>(null);

  const looksLikeWorktree = () => props.cwd().includes('/worktrees/');

  const refresh = () => {
    const devId = props.deviceId();
    const cwd = props.cwd();
    if (!devId || !cwd || !looksLikeWorktree()) {
      info.set(null);
      return;
    }
    void (async () => {
      try {
        const res = await props.requestDevice(devId, { k: 'worktree.info', cwd });
        if (res.k === 'worktree.info' && res.info.isWorktree) info.set(res.info);
        else info.set(null);
      } catch {
        info.set(null);
      }
    })();
  };

  effect(() => {
    void props.deviceId();
    void props.cwd();
    note.set('');
    verdict.set(null);
    confirmAction.set(null);
    refresh();
  });

  const runAction = (kind: 'worktree.verify' | 'worktree.pr' | 'worktree.merge' | 'worktree.clean') => {
    const devId = props.deviceId();
    const cwd = props.cwd();
    if (!devId || !cwd || busy()) return;
    busy.set(true);
    note.set('');
    confirmAction.set(null);
    if (kind === 'worktree.verify') verdict.set(null);
    void (async () => {
      try {
        const res = await props.requestDevice(devId, { k: kind, cwd });
        if (res.k === 'worktree.verify') {
          verdict.set({
            ok: res.ok,
            command: res.command,
            exitCode: res.exitCode,
            output: res.output,
            durationMs: res.durationMs,
          });
        } else if (res.k === 'worktree.pr') note.set(`PR opened: ${res.url}`);
        else if (res.k === 'worktree.merge') note.set(`Merged ${res.branch} → ${res.mergedInto}`);
        else if (res.k === 'worktree.clean') {
          note.set(`Cleaned worktree ${res.branch}`);
          info.set(null);
          verdict.set(null);
        } else if (res.k === 'error') {
          note.set(`Error: ${res.message}`);
        }
        if (kind !== 'worktree.clean') refresh();
      } catch (e) {
        note.set(e instanceof Error ? e.message : String(e));
      } finally {
        busy.set(false);
      }
    })();
  };

  const sendFixPrompt = () => {
    const v = verdict();
    if (!v || v.ok || !props.onSendPrompt) return;
    const excerpt = v.output.length > 2_500 ? v.output.slice(-2_500) : v.output;
    props.onSendPrompt(
      `Verification failed in this worktree (\`${v.command}\`, exit ${v.exitCode}). Please diagnose and fix the failure, then re-run verification:\n\n\`\`\`\n${excerpt}\n\`\`\``,
    );
  };

  return (
    <If when={info() !== null || note() !== ''}>
      <View class="rounded-lg border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 gap-1.5">
        <If when={info() !== null}>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-row items-center gap-2">
              <Text class="text-xs font-mono font-semibold text-foreground">⎇ {info()!.branch}</Text>
              <Text class="text-[11px] text-muted-foreground">
                +{info()!.ahead} commits · {info()!.dirtyFiles} dirty · base {info()!.baseBranch}
              </Text>
            </View>
            <View class="flex-row flex-wrap gap-1.5">
              <View
                role="button"
                onPress={() => runAction('worktree.verify')}
                class="rounded-md border border-emerald-500/50 bg-background px-2.5 py-1"
              >
                <Text class="text-xs font-medium text-foreground">{busy() ? '…' : 'Verify'}</Text>
              </View>
              <View role="button" onPress={() => runAction('worktree.pr')} class="rounded-md bg-primary px-2.5 py-1">
                <Text class="text-xs font-medium text-primary-foreground">{busy() ? '…' : 'Open PR'}</Text>
              </View>
              <If when={confirmAction() !== 'merge'}>
                <View
                  role="button"
                  onPress={() => confirmAction.set('merge')}
                  class="rounded-md border border-border bg-background px-2.5 py-1"
                >
                  <Text class="text-xs text-foreground">Merge</Text>
                </View>
              </If>
              <If when={confirmAction() === 'merge'}>
                <View
                  role="button"
                  onPress={() => runAction('worktree.merge')}
                  class="rounded-md bg-amber-600 px-2.5 py-1"
                >
                  <Text class="text-xs font-medium text-white">Confirm Merge</Text>
                </View>
              </If>
              <If when={confirmAction() !== 'clean'}>
                <View
                  role="button"
                  onPress={() => confirmAction.set('clean')}
                  class="rounded-md border border-red-500/40 bg-background px-2.5 py-1"
                >
                  <Text class="text-xs text-red-500">Clean</Text>
                </View>
              </If>
              <If when={confirmAction() === 'clean'}>
                <View
                  role="button"
                  onPress={() => runAction('worktree.clean')}
                  class="rounded-md bg-red-600 px-2.5 py-1"
                >
                  <Text class="text-xs font-medium text-white">Confirm Remove</Text>
                </View>
              </If>
            </View>
          </View>
        </If>

        <If when={verdict() !== null}>
          <View
            class={
              verdict()!.ok
                ? 'rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 gap-1'
                : 'rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 gap-1.5'
            }
          >
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class={verdict()!.ok ? 'text-xs font-medium text-emerald-600' : 'text-xs font-medium text-red-500'}>
                {verdict()!.ok
                  ? `✓ Verified: ${verdict()!.command} (${formatDuration(verdict()!.durationMs)})`
                  : `✗ Failed (exit ${verdict()!.exitCode}): ${verdict()!.command} (${formatDuration(verdict()!.durationMs)})`}
              </Text>
              <If when={!verdict()!.ok && Boolean(props.onSendPrompt)}>
                <View role="button" onPress={sendFixPrompt} class="rounded-md bg-red-600 px-2.5 py-1">
                  <Text class="text-xs font-medium text-white">Fix with Agent</Text>
                </View>
              </If>
            </View>
            <If when={!verdict()!.ok}>
              <Text class="text-[11px] font-mono text-muted-foreground">{verdict()!.output.slice(-600)}</Text>
            </If>
          </View>
        </If>

        <If when={note() !== ''}>
          <Text class="text-xs font-mono text-muted-foreground">{note()}</Text>
        </If>
      </View>
    </If>
  );
}
