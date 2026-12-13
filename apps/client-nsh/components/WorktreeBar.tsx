/**
 * One-click Git Worktree lifecycle bar (Open PR / Merge / Clean) shown inside
 * SessionView when a session runs inside an isolated `pharos/*` worktree.
 */
import { effect, signal, Text, View } from 'nsh';
import type { DeviceRequest, DeviceResponse, WorktreeInfo } from '../lib/control';

export interface WorktreeBarProps {
  deviceId: { (): string | null };
  cwd: { (): string };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
}

export function WorktreeBar(props: WorktreeBarProps) {
  const info = signal<WorktreeInfo | null>(null);
  const busy = signal(false);
  const note = signal('');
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
    confirmAction.set(null);
    refresh();
  });

  const runAction = (kind: 'worktree.pr' | 'worktree.merge' | 'worktree.clean') => {
    const devId = props.deviceId();
    const cwd = props.cwd();
    if (!devId || !cwd || busy()) return;
    busy.set(true);
    note.set('');
    confirmAction.set(null);
    void (async () => {
      try {
        const res = await props.requestDevice(devId, { k: kind, cwd });
        if (res.k === 'worktree.pr') note.set(`PR opened: ${res.url}`);
        else if (res.k === 'worktree.merge') note.set(`Merged ${res.branch} → ${res.mergedInto}`);
        else if (res.k === 'worktree.clean') {
          note.set(`Cleaned worktree ${res.branch}`);
          info.set(null);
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
        <If when={note() !== ''}>
          <Text class="text-xs font-mono text-muted-foreground">{note()}</Text>
        </If>
      </View>
    </If>
  );
}
