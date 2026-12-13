/**
 * On-demand remote display screenshot (`screen.capture` over `dev.req/dev.res`)
 * with optional 3-second auto-refresh. Works across all 6 nsh targets without WebRTC.
 */
import { cleanup, Image, signal, Text, View } from 'nsh';
import type { DeviceRequest, DeviceResponse, DeviceSummary } from '../lib/control';

export interface RemoteCaptureSectionProps {
  devices: { (): DeviceSummary[] };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
}

export function RemoteCaptureSection(props: RemoteCaptureSectionProps) {
  const pickedDeviceId = signal('');
  const imageSrc = signal('');
  const meta = signal('');
  const error = signal('');
  const busy = signal(false);
  const autoRefresh = signal(false);
  let timer: ReturnType<typeof setInterval> | null = null;

  const onlineDevices = () => props.devices().filter((d) => d.online);
  const currentDevice = () => onlineDevices().find((d) => d.id === pickedDeviceId()) ?? onlineDevices()[0];

  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  cleanup(stopTimer);

  const captureOnce = () => {
    const dev = currentDevice();
    if (!dev || busy()) return;
    busy.set(true);
    error.set('');
    void (async () => {
      try {
        const res = await props.requestDevice(dev.id, { k: 'screen.capture', maxWidth: 1280 });
        if (res.k === 'screen.capture') {
          imageSrc.set(`data:${res.mime};base64,${res.dataB64}`);
          meta.set(`${dev.name} · ${Math.round(res.bytes / 1024)} KB · ${new Date().toLocaleTimeString()}`);
        } else if (res.k === 'error') {
          error.set(res.message);
          autoRefresh.set(false);
          stopTimer();
        }
      } catch (e) {
        error.set(e instanceof Error ? e.message : String(e));
        autoRefresh.set(false);
        stopTimer();
      } finally {
        busy.set(false);
      }
    })();
  };

  const toggleAuto = () => {
    const next = !autoRefresh();
    autoRefresh.set(next);
    stopTimer();
    if (next) {
      captureOnce();
      timer = setInterval(captureOnce, 3_000);
    }
  };

  return (
    <View class="rounded-xl border border-border bg-card/50 p-4 gap-3">
      <View class="flex-row flex-wrap justify-between items-center gap-2">
        <View class="gap-0.5">
          <Text class="text-sm font-semibold text-foreground">Remote Screenshot (On-Demand)</Text>
          <Text class="text-xs text-muted-foreground">
            Capture any online machine over the encrypted relay channel — no WebRTC or VPN required.
          </Text>
        </View>
        <View class="flex-row gap-1.5 items-center">
          <View role="button" onPress={captureOnce} class="rounded-md bg-primary px-3 py-1.5">
            <Text class="text-xs font-medium text-primary-foreground">{busy() ? 'Capturing…' : 'Capture'}</Text>
          </View>
          <View
            role="button"
            onPress={toggleAuto}
            class={
              autoRefresh()
                ? 'rounded-md border border-emerald-500/60 bg-emerald-500/15 px-2.5 py-1.5'
                : 'rounded-md border border-border bg-background px-2.5 py-1.5'
            }
          >
            <Text class="text-xs text-foreground">{autoRefresh() ? '● Auto 3s' : 'Auto 3s'}</Text>
          </View>
        </View>
      </View>

      <If when={onlineDevices().length > 1}>
        <View class="flex-row flex-wrap gap-1.5">
          <Each of={onlineDevices()}>
            {(dev) => (
              <View
                role="button"
                onPress={() => pickedDeviceId.set(dev().id)}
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

      <If when={error() !== ''}>
        <Text class="text-xs text-red-500">{error()}</Text>
      </If>

      <If when={meta() !== ''}>
        <Text class="text-[11px] font-mono text-muted-foreground">{meta()}</Text>
      </If>

      <If when={imageSrc() !== ''}>
        <View class="rounded-lg border border-border overflow-hidden h-80 bg-background">
          <Image src={imageSrc()} class="w-full h-full" />
        </View>
      </If>
    </View>
  );
}
