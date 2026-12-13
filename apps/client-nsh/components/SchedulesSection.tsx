/**
 * Recurring Scheduled Tasks (5-field cron + `every <N><m|h|d>`) management panel,
 * rendered inside FleetPanel so users can schedule automated agent jobs from Web or phone.
 */
import { effect, signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import type { DeviceRequest, DeviceResponse, DeviceSummary, ScheduledTask } from '../lib/control';

const PRESETS = [
  ['Every 30m', 'every 30m'],
  ['Hourly', 'every 1h'],
  ['Daily 9:00', '0 9 * * *'],
  ['Weekdays 9:30', '30 9 * * 1-5'],
] as const;

export interface SchedulesSectionProps {
  device: { (): DeviceSummary | undefined };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
}

export function SchedulesSection(props: SchedulesSectionProps) {
  const tasks = signal<ScheduledTask[]>([]);
  const name = signal('');
  const schedule = signal('0 9 * * 1-5');
  const prompt = signal('');
  const cwd = signal('');
  const useWorktree = signal(false);
  const note = signal('');
  const busy = signal(false);

  const loadTasks = () => {
    const dev = props.device();
    if (!dev) return;
    busy.set(true);
    void (async () => {
      try {
        const res = await props.requestDevice(dev.id, { k: 'schedule.list' });
        if (res.k === 'schedule.list') tasks.set(res.tasks);
        else if (res.k === 'error') note.set(res.message);
      } catch (e) {
        note.set(e instanceof Error ? e.message : String(e));
      } finally {
        busy.set(false);
      }
    })();
  };

  effect(() => {
    const dev = props.device();
    if (!dev) return;
    if (!cwd()) cwd.set(dev.projects[0] ?? '~');
    loadTasks();
  });

  const saveNew = () => {
    const dev = props.device();
    if (!dev || !name().trim() || !prompt().trim()) {
      note.set('Enter a task name and prompt.');
      return;
    }
    busy.set(true);
    note.set('');
    const harness = dev.harnesses?.[0]?.name ?? 'claude';
    void (async () => {
      try {
        const res = await props.requestDevice(dev.id, {
          k: 'schedule.save',
          task: {
            id: '',
            name: name().trim(),
            schedule: schedule().trim(),
            prompt: prompt().trim(),
            cwd: cwd().trim() || dev.projects[0] || '~',
            harness,
            worktree: useWorktree(),
            enabled: true,
          },
        });
        if (res.k === 'schedule.save') {
          name.set('');
          prompt.set('');
          note.set(`Scheduled "${res.task.name}" (${res.task.schedule})`);
          loadTasks();
        } else if (res.k === 'error') {
          note.set(res.message);
        }
      } catch (e) {
        note.set(e instanceof Error ? e.message : String(e));
      } finally {
        busy.set(false);
      }
    })();
  };

  const toggleEnabled = (task: ScheduledTask) => {
    const dev = props.device();
    if (!dev) return;
    void (async () => {
      const res = await props.requestDevice(dev.id, {
        k: 'schedule.save',
        task: { ...task, enabled: !task.enabled },
      });
      if (res.k === 'error') note.set(res.message);
      else loadTasks();
    })();
  };

  const runNow = (task: ScheduledTask) => {
    const dev = props.device();
    if (!dev) return;
    note.set(`Triggering "${task.name}"…`);
    void (async () => {
      try {
        const res = await props.requestDevice(dev.id, { k: 'schedule.runNow', id: task.id });
        if (res.k === 'schedule.runNow' && res.ok) {
          note.set(`Started "${task.name}" (${res.sessionId?.slice(0, 8) ?? 'ok'})`);
          loadTasks();
        } else if (res.k === 'error') {
          note.set(res.message);
        }
      } catch (e) {
        note.set(e instanceof Error ? e.message : String(e));
      }
    })();
  };

  const removeTask = (id: string) => {
    const dev = props.device();
    if (!dev) return;
    void (async () => {
      const res = await props.requestDevice(dev.id, { k: 'schedule.delete', id });
      if (res.k === 'error') note.set(res.message);
      else loadTasks();
    })();
  };

  return (
    <View class="rounded-xl border border-border bg-card/50 p-4 gap-3">
      <View class="flex-row justify-between items-center">
        <View class="gap-0.5">
          <Text class="text-sm font-semibold text-foreground">Scheduled Tasks ({tasks().length})</Text>
          <Text class="text-xs text-muted-foreground">
            Run recurring agent jobs on cron (`0 9 * * 1-5`) or interval (`every 30m`) — always with local permissions.
          </Text>
        </View>
        <View role="button" onPress={loadTasks} class="rounded-md border border-border bg-background px-2.5 py-1">
          <Text class="text-xs text-foreground">{busy() ? '…' : 'Refresh'}</Text>
        </View>
      </View>

      {/* New schedule composer */}
      <View class="rounded-lg border border-border bg-background p-3 gap-2">
        <View class="flex-row flex-wrap gap-2">
          <Input
            class="flex-1 min-w-36 rounded-md border border-border px-2.5 py-1.5 text-xs text-foreground"
            value={name()}
            onChange={(e) => name.set(e.value)}
            placeholder="Task name (e.g. Morning Slack + Meegle Triage)"
          />
          <Input
            class="w-40 rounded-md border border-border px-2.5 py-1.5 text-xs font-mono text-foreground"
            value={schedule()}
            onChange={(e) => schedule.set(e.value)}
            placeholder="0 9 * * 1-5 or every 30m"
          />
        </View>

        <View class="flex-row flex-wrap gap-1.5 items-center">
          {PRESETS.map(([label, expr]) => (
            <View
              role="button"
              onPress={() => schedule.set(expr)}
              class={
                schedule() === expr
                  ? 'rounded-full bg-primary/10 border border-primary/50 px-2 py-0.5'
                  : 'rounded-full border border-border px-2 py-0.5'
              }
            >
              <Text class="text-[11px] text-foreground">{label}</Text>
            </View>
          ))}
          <View
            role="button"
            onPress={() => useWorktree.set(!useWorktree())}
            class={
              useWorktree()
                ? 'rounded-full bg-emerald-500/15 border border-emerald-500/60 px-2 py-0.5'
                : 'rounded-full border border-border px-2 py-0.5'
            }
          >
            <Text class="text-[11px] text-foreground">⎇ Worktree</Text>
          </View>
        </View>

        <Input
          class="rounded-md border border-border px-2.5 py-1.5 text-xs font-mono text-muted-foreground"
          value={cwd()}
          onChange={(e) => cwd.set(e.value)}
          placeholder="Working directory (e.g. ~/projects/app)"
        />

        <View class="flex-row gap-2 items-center">
          <Input
            class="flex-1 rounded-md border border-border px-2.5 py-1.5 text-xs text-foreground"
            value={prompt()}
            onChange={(e) => prompt.set(e.value)}
            onSubmit={saveNew}
            submitBehavior="submit"
            placeholder="What should the agent do on each run?"
          />
          <View role="button" onPress={saveNew} class="rounded-md bg-primary px-3 py-1.5">
            <Text class="text-xs font-medium text-primary-foreground">Add</Text>
          </View>
        </View>
      </View>

      <If when={note() !== ''}>
        <Text class="text-xs text-muted-foreground">{note()}</Text>
      </If>

      <Each of={tasks()}>
        {(item) => (
          <View class="rounded-lg border border-border bg-background p-3 gap-1.5">
            <View class="flex-row flex-wrap justify-between items-center gap-2">
              <View class="gap-0.5">
                <Text class="text-xs font-semibold text-foreground">
                  {item().enabled ? '● ' : '○ '}
                  {item().name}
                </Text>
                <Text class="text-[11px] font-mono text-muted-foreground">
                  {item().schedule} · {item().harness}
                  {item().worktree ? ' · ⎇ worktree' : ''}
                  {item().lastRunAt ? ` · last ${new Date(item().lastRunAt!).toLocaleTimeString()}` : ''}
                </Text>
              </View>
              <View class="flex-row gap-1.5">
                <View role="button" onPress={() => runNow(item())} class="rounded-md bg-primary px-2.5 py-1">
                  <Text class="text-[11px] font-medium text-primary-foreground">Run now</Text>
                </View>
                <View
                  role="button"
                  onPress={() => toggleEnabled(item())}
                  class="rounded-md border border-border px-2 py-1"
                >
                  <Text class="text-[11px] text-foreground">{item().enabled ? 'Pause' : 'Resume'}</Text>
                </View>
                <View
                  role="button"
                  onPress={() => removeTask(item().id)}
                  class="rounded-md border border-red-500/40 px-2 py-1"
                >
                  <Text class="text-[11px] text-red-500">Delete</Text>
                </View>
              </View>
            </View>
            <Text class="text-xs text-muted-foreground">{item().prompt}</Text>
          </View>
        )}
      </Each>
    </View>
  );
}
