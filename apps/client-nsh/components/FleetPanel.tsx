/**
 * Fleet Brain panel: list, read, and edit ~/.config/agents/fleet files on any online device.
 */
import { signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import type { DeviceRequest, DeviceResponse, DeviceSummary, FleetListEntry } from '../lib/control';
import { t } from '../lib/i18n';
import { SchedulesSection } from './SchedulesSection';

const FLEET_DIRS = ['memory', 'policies', 'agents', 'channels'] as const;

export interface FleetPanelProps {
  devices: { (): DeviceSummary[] };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
}

export function FleetPanel(props: FleetPanelProps) {
  const onlineDevices = () => props.devices().filter((d) => d.online);
  const selectedDeviceId = signal(onlineDevices()[0]?.id ?? '');
  const selectedDir = signal<string>('memory');
  const entries = signal<FleetListEntry[]>([]);
  const activePath = signal('');
  const editorText = signal('');
  const notice = signal('');
  const loading = signal(false);

  const currentDevice = (): DeviceSummary | undefined => {
    const list = onlineDevices();
    return list.find((d) => d.id === selectedDeviceId()) ?? list[0];
  };

  const loadDir = async (dir: string) => {
    const dev = currentDevice();
    selectedDir.set(dir);
    activePath.set('');
    editorText.set('');
    if (!dev) {
      notice.set('No online device');
      return;
    }
    loading.set(true);
    notice.set('');
    try {
      const res = await props.requestDevice(dev.id, { k: 'fleet.list', dir });
      if (res.k === 'fleet.list') {
        entries.set(res.entries);
        if (res.entries.length === 0) notice.set(`No files in ${dir}/`);
      } else if (res.k === 'error') {
        entries.set([]);
        notice.set(res.message);
      }
    } catch (e) {
      notice.set(e instanceof Error ? e.message : String(e));
    } finally {
      loading.set(false);
    }
  };

  const openFile = async (path: string) => {
    const dev = currentDevice();
    if (!dev) return;
    loading.set(true);
    notice.set('');
    try {
      const res = await props.requestDevice(dev.id, { k: 'fleet.read', path });
      if (res.k === 'fleet.read') {
        activePath.set(res.path);
        editorText.set(res.content);
      } else if (res.k === 'error') {
        notice.set(res.message);
      }
    } catch (e) {
      notice.set(e instanceof Error ? e.message : String(e));
    } finally {
      loading.set(false);
    }
  };

  const saveFile = async () => {
    const dev = currentDevice();
    const path = activePath();
    if (!dev || !path) return;
    loading.set(true);
    notice.set('');
    try {
      const res = await props.requestDevice(dev.id, {
        k: 'fleet.write',
        path,
        content: editorText(),
      });
      if (res.k === 'fleet.write') {
        notice.set(`Saved ${path} (${res.bytes} bytes)`);
      } else if (res.k === 'error') {
        notice.set(res.message);
      }
    } catch (e) {
      notice.set(e instanceof Error ? e.message : String(e));
    } finally {
      loading.set(false);
    }
  };

  return (
    <View class="gap-4">
      <If when={onlineDevices().length > 0}>
        <SchedulesSection device={currentDevice} requestDevice={props.requestDevice} />
      </If>
      <View class="gap-0.5">
        <Text class="text-base font-semibold text-foreground">{t('fleetTitle')}</Text>
        <Text class="text-xs text-muted-foreground">{t('fleetHint')}</Text>
      </View>

      <View class="flex-row flex-wrap gap-2 items-center">
        <Each of={onlineDevices()}>
          {(dev) => (
            <View
              role="button"
              onPress={() => {
                selectedDeviceId.set(dev().id);
                void loadDir(selectedDir());
              }}
              class={
                currentDevice()?.id === dev().id
                  ? 'rounded-(--radius) bg-primary px-3 py-1.5'
                  : 'rounded-(--radius) border border-border px-3 py-1.5'
              }
            >
              <Text
                class={
                  currentDevice()?.id === dev().id
                    ? 'text-xs font-medium text-primary-foreground'
                    : 'text-xs text-foreground'
                }
              >
                {dev().name}
              </Text>
            </View>
          )}
        </Each>
        <View
          role="button"
          onPress={() => void loadDir(selectedDir())}
          class="rounded-(--radius) border border-border px-3 py-1.5"
        >
          <Text class="text-xs text-foreground">{loading() ? '…' : t('refresh')}</Text>
        </View>
      </View>

      <View class="flex-row flex-wrap gap-1.5">
        <Each of={[...FLEET_DIRS]}>
          {(dir) => (
            <View
              role="button"
              onPress={() => void loadDir(dir())}
              class={
                selectedDir() === dir()
                  ? 'rounded-(--radius) bg-primary px-2.5 py-1'
                  : 'rounded-(--radius) border border-border px-2.5 py-1'
              }
            >
              <Text class={selectedDir() === dir() ? 'text-xs text-primary-foreground' : 'text-xs text-foreground'}>
                {dir()}/
              </Text>
            </View>
          )}
        </Each>
      </View>

      <If when={notice() !== ''}>
        <Text class="text-xs text-muted-foreground">{notice()}</Text>
      </If>

      <View class="gap-1.5">
        <Each of={entries()}>
          {(entry) => (
            <View
              role="button"
              onPress={() => void openFile(entry().path)}
              class={
                activePath() === entry().path
                  ? 'flex-row justify-between rounded-(--radius) border-2 border-primary px-3 py-2'
                  : 'flex-row justify-between rounded-(--radius) border border-border px-3 py-2'
              }
            >
              <Text class="text-xs font-mono text-foreground">{entry().path}</Text>
              <Text class="text-xs text-muted-foreground">{entry().bytes} B</Text>
            </View>
          )}
        </Each>
      </View>

      <If when={activePath() !== ''}>
        <View class="rounded-(--radius) border border-border p-3 gap-2">
          <View class="flex-row justify-between items-center">
            <Text class="text-xs font-mono font-semibold text-foreground">{activePath()}</Text>
            <View role="button" onPress={() => void saveFile()} class="rounded-(--radius) bg-primary px-3 py-1">
              <Text class="text-xs font-medium text-primary-foreground">{t('save')}</Text>
            </View>
          </View>
          <Input
            class="rounded-(--radius) border border-border px-3 py-2 text-xs font-mono text-foreground"
            value={editorText()}
            onChange={(e) => editorText.set(e.value)}
            placeholder="File content…"
          />
        </View>
      </If>
    </View>
  );
}
