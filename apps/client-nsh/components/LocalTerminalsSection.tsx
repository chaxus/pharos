/**
 * Local terminal adoption panel (`herdr` / `tmux`): discover panes the user
 * already opened on a connected machine, capture scrollback, and send input.
 */
import { signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import type { DeviceRequest, DeviceResponse, DeviceSummary, LocalTerminalPane } from '../lib/control';

export interface LocalTerminalsSectionProps {
  devices: { (): DeviceSummary[] };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
}

export function LocalTerminalsSection(props: LocalTerminalsSectionProps) {
  const pickedDeviceId = signal('');
  const panes = signal<LocalTerminalPane[]>([]);
  const activePane = signal<LocalTerminalPane | null>(null);
  const output = signal('');
  const cmdInput = signal('');
  const status = signal('');
  const busy = signal(false);

  const onlineDevices = () => props.devices().filter((d) => d.online);
  const currentDevice = () => onlineDevices().find((d) => d.id === pickedDeviceId()) ?? onlineDevices()[0];

  const loadPanes = () => {
    const dev = currentDevice();
    if (!dev) return;
    busy.set(true);
    status.set('');
    void (async () => {
      try {
        const res = await props.requestDevice(dev.id, { k: 'term.list' });
        if (res.k === 'term.list') {
          panes.set(res.panes);
          if (res.panes.length === 0) status.set('No active herdr or tmux panes found on this machine.');
        } else if (res.k === 'error') {
          status.set(res.message);
        }
      } catch (e) {
        status.set(e instanceof Error ? e.message : String(e));
      } finally {
        busy.set(false);
      }
    })();
  };

  const capturePane = (pane: LocalTerminalPane) => {
    const dev = currentDevice();
    if (!dev) return;
    activePane.set(pane);
    busy.set(true);
    void (async () => {
      try {
        const res = await props.requestDevice(dev.id, {
          k: 'term.capture',
          backend: pane.backend,
          target: pane.target,
          lines: 100,
        });
        if (res.k === 'term.capture') output.set(res.output || '(empty pane)');
        else if (res.k === 'error') status.set(res.message);
      } catch (e) {
        status.set(e instanceof Error ? e.message : String(e));
      } finally {
        busy.set(false);
      }
    })();
  };

  const sendInput = () => {
    const dev = currentDevice();
    const pane = activePane();
    const text = cmdInput().trim();
    if (!dev || !pane || !text) return;
    cmdInput.set('');
    void (async () => {
      try {
        const res = await props.requestDevice(dev.id, {
          k: 'term.send',
          backend: pane.backend,
          target: pane.target,
          text,
          enter: true,
        });
        if (res.k === 'error') status.set(res.message);
        else setTimeout(() => capturePane(pane), 450);
      } catch (e) {
        status.set(e instanceof Error ? e.message : String(e));
      }
    })();
  };

  return (
    <View class="rounded-xl border border-border bg-card/50 p-4 gap-3">
      <View class="flex-row justify-between items-center">
        <View class="gap-0.5">
          <Text class="text-sm font-semibold text-foreground">Local Terminals (herdr / tmux)</Text>
          <Text class="text-xs text-muted-foreground">
            Adopt terminal panes already running on your machines — inspect output or send commands.
          </Text>
        </View>
        <View role="button" onPress={loadPanes} class="rounded-md border border-border bg-background px-2.5 py-1">
          <Text class="text-xs text-foreground">{busy() ? '…' : 'Scan panes'}</Text>
        </View>
      </View>

      <If when={onlineDevices().length > 1}>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={onlineDevices()}>
            {(dev) => (
              <View
                role="button"
                onPress={() => {
                  pickedDeviceId.set(dev().id);
                  panes.set([]);
                  activePane.set(null);
                  output.set('');
                }}
                class={
                  currentDevice()?.id === dev().id
                    ? 'rounded-full bg-primary/10 border border-primary/50 px-2.5 py-0.5'
                    : 'rounded-full border border-border px-2.5 py-0.5'
                }
              >
                <Text class="text-xs text-foreground">● {dev().name}</Text>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={status() !== ''}>
        <Text class="text-xs text-muted-foreground">{status()}</Text>
      </If>

      <If when={panes().length > 0}>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={panes()}>
            {(p) => (
              <View
                role="button"
                onPress={() => capturePane(p())}
                class={
                  activePane()?.target === p().target && activePane()?.backend === p().backend
                    ? 'rounded-lg bg-primary px-2.5 py-1'
                    : 'rounded-lg border border-border bg-background px-2.5 py-1'
                }
              >
                <Text
                  class={
                    activePane()?.target === p().target && activePane()?.backend === p().backend
                      ? 'text-xs font-mono text-primary-foreground'
                      : 'text-xs font-mono text-foreground'
                  }
                >
                  [{p().backend}] {p().title} ({p().command})
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>

      <If when={activePane() !== null}>
        <View class="gap-2">
          <View class="rounded-lg border border-border bg-muted/40 p-3">
            <Text class="text-[11px] font-mono text-foreground">{output() || 'Loading…'}</Text>
          </View>
          <View class="flex-row gap-2 items-center">
            <Input
              class="flex-1 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-mono text-foreground"
              value={cmdInput()}
              onChange={(e) => cmdInput.set(e.value)}
              onSubmit={sendInput}
              submitBehavior="submit"
              placeholder="Send command to this terminal pane…"
            />
            <View role="button" onPress={sendInput} class="rounded-lg bg-primary px-3 py-1.5">
              <Text class="text-xs font-medium text-primary-foreground">Send</Text>
            </View>
            <View
              role="button"
              onPress={() => {
                const p = activePane();
                if (p) capturePane(p);
              }}
              class="rounded-lg border border-border bg-background px-2.5 py-1.5"
            >
              <Text class="text-xs text-foreground">Refresh</Text>
            </View>
          </View>
        </View>
      </If>
    </View>
  );
}
