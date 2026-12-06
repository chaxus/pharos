/**
 * Token Usage & Transcript Logs panel (queries the device via dev.req / dev.res).
 * Counts tokens only — never estimates money.
 */
import { signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import {
  formatTokens,
  sumUsageRows,
  type DeviceRequest,
  type DeviceResponse,
  type DeviceSummary,
  type TranscriptEntry,
  type UsageRow,
} from '../lib/control';
import { t } from '../lib/i18n';

export interface UsageLogsPanelProps {
  devices: { (): DeviceSummary[] };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
}

export function UsageLogsPanel(props: UsageLogsPanelProps) {
  const onlineDevices = () => props.devices().filter((d) => d.online);
  const selectedDeviceId = signal(onlineDevices()[0]?.id ?? '');
  const historyToken = signal('');
  const rows = signal<UsageRow[]>([]);
  const transcripts = signal<TranscriptEntry[]>([]);
  const notice = signal('');
  const loading = signal(false);

  const currentDevice = (): DeviceSummary | undefined => {
    const list = onlineDevices();
    return list.find((d) => d.id === selectedDeviceId()) ?? list[0];
  };

  const loadAll = async () => {
    const dev = currentDevice();
    if (!dev) {
      notice.set('No online device');
      return;
    }
    loading.set(true);
    notice.set('');
    const token = historyToken().trim() || undefined;
    try {
      const [usageRes, logRes] = await Promise.all([
        props.requestDevice(dev.id, { k: 'usage.stats', sinceDays: 14, token }),
        props.requestDevice(dev.id, { k: 'log.index', limit: 25, token }),
      ]);
      if (usageRes.k === 'usage.stats') {
        rows.set(usageRes.rows);
      } else if (usageRes.k === 'error') {
        rows.set([]);
        notice.set(usageRes.message);
      }
      if (logRes.k === 'log.index') {
        transcripts.set(logRes.entries);
      } else if (logRes.k === 'error' && notice() === '') {
        transcripts.set([]);
        notice.set(logRes.message);
      }
    } catch (e) {
      notice.set(e instanceof Error ? e.message : String(e));
    } finally {
      loading.set(false);
    }
  };

  const totals = () => sumUsageRows(rows());

  return (
    <View class="gap-3">
      <View class="gap-0.5">
        <Text class="text-base font-semibold text-foreground">{t('usageTitle')}</Text>
        <Text class="text-xs text-muted-foreground">{t('usageHint')}</Text>
      </View>

      <View class="flex-row flex-wrap gap-2">
        <Each of={onlineDevices()}>
          {(dev) => (
            <View
              role="button"
              onPress={() => selectedDeviceId.set(dev().id)}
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
      </View>

      <View class="flex-row gap-2 items-center">
        <Input
          class="flex-1 rounded-(--radius) border border-border px-3 py-2 text-xs text-foreground"
          value={historyToken()}
          onChange={(e) => historyToken.set(e.value)}
          placeholder={t('historyTokenPlaceholder')}
          masked
        />
        <View role="button" onPress={() => void loadAll()} class="rounded-(--radius) bg-primary px-4 py-2">
          <Text class="text-xs font-medium text-primary-foreground">{loading() ? '…' : t('loadStats')}</Text>
        </View>
      </View>

      <If when={notice() !== ''}>
        <Text class="text-xs text-red-500">{notice()}</Text>
      </If>

      <If when={rows().length > 0}>
        <View class="flex-row gap-2">
          <View class="flex-1 rounded-(--radius) border border-border p-3 gap-0.5">
            <Text class="text-xs text-muted-foreground">{t('inputTokens')}</Text>
            <Text class="text-base font-semibold text-foreground">{formatTokens(totals().input)}</Text>
          </View>
          <View class="flex-1 rounded-(--radius) border border-border p-3 gap-0.5">
            <Text class="text-xs text-muted-foreground">{t('outputTokens')}</Text>
            <Text class="text-base font-semibold text-foreground">{formatTokens(totals().output)}</Text>
          </View>
          <View class="flex-1 rounded-(--radius) border border-border p-3 gap-0.5">
            <Text class="text-xs text-muted-foreground">{t('cacheRead')}</Text>
            <Text class="text-base font-semibold text-foreground">{formatTokens(totals().cacheRead)}</Text>
          </View>
        </View>

        <View class="gap-1">
          <Each of={rows().slice(0, 15)}>
            {(row) => {
              const r = row();
              return (
                <View class="flex-row justify-between rounded-(--radius) border border-border px-3 py-1.5">
                  <Text class="text-xs font-mono text-foreground">
                    {r.day} · {r.model}
                  </Text>
                  <Text class="text-xs font-mono text-muted-foreground">
                    in {formatTokens(r.inputTokens)} / out {formatTokens(r.outputTokens)}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <If when={transcripts().length > 0}>
        <View class="gap-1.5">
          <Text class="text-xs font-medium text-muted-foreground">
            {t('recentLogs')} ({transcripts().length})
          </Text>
          <Each of={transcripts()}>
            {(entry) => {
              const item = entry();
              return (
                <View class="rounded-(--radius) border border-border px-3 py-2 gap-0.5">
                  <Text class="text-xs font-medium text-foreground">{item.title || item.id}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {item.agent} · {item.cwd} · {Math.max(1, Math.round(item.bytes / 1024))} KB
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );
}
