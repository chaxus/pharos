/**
 * Optional desktop right-hand workspace drawer (inspired by deepseek-harness `ui-sidebar-files`).
 *
 * Browses files strictly inside the device's allowed project roots via `fs.list` / `fs.read`,
 * masks detected secrets by default, and lets the user insert `@path` into the chat composer.
 */
import { Scroll, signal, Text, View } from 'nsh';
import type { DeviceRequest, DeviceResponse, FsEntry } from '../lib/control';
import { t } from '../lib/i18n';
import { maskSecrets } from '../lib/secret-mask';

export interface WorkspaceDrawerProps {
  deviceId: { (): string | null };
  rootDir: { (): string };
  requestDevice: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
  onEntriesLoaded?: (names: string[]) => void;
  onInsertMention?: (fileName: string) => void;
  onClose: () => void;
}

export function WorkspaceDrawer(props: WorkspaceDrawerProps) {
  const relDir = signal('');
  const entries = signal<FsEntry[]>([]);
  const previewPath = signal('');
  const previewRaw = signal('');
  const revealSecrets = signal(false);
  const loading = signal(false);
  const error = signal('');

  const loadDir = async (nextRel: string) => {
    const devId = props.deviceId();
    const root = props.rootDir();
    if (!devId || !root) return;
    loading.set(true);
    error.set('');
    try {
      const res = await props.requestDevice(devId, { k: 'fs.list', root, rel: nextRel });
      if (res.k === 'fs.list') {
        relDir.set(res.rel);
        entries.set(res.entries);
        props.onEntriesLoaded?.(res.entries.filter((e) => !e.isDir).map((e) => e.name));
      } else if (res.k === 'error') {
        error.set(res.message);
      }
    } catch (e) {
      error.set(e instanceof Error ? e.message : String(e));
    } finally {
      loading.set(false);
    }
  };

  const openEntry = async (entry: FsEntry) => {
    if (entry.isDir) {
      const nextRel = relDir() ? `${relDir()}/${entry.name}` : entry.name;
      await loadDir(nextRel);
      return;
    }
    const devId = props.deviceId();
    if (!devId) return;
    loading.set(true);
    error.set('');
    revealSecrets.set(false);
    try {
      const res = await props.requestDevice(devId, { k: 'fs.read', path: entry.path, maxBytes: 16_384 });
      if (res.k === 'fs.read') {
        previewPath.set(entry.name);
        previewRaw.set(res.content);
      } else if (res.k === 'error') {
        error.set(res.message);
      }
    } catch (e) {
      error.set(e instanceof Error ? e.message : String(e));
    } finally {
      loading.set(false);
    }
  };

  const goUp = () => {
    const cur = relDir();
    if (!cur) return;
    const parts = cur.split('/').filter(Boolean);
    parts.pop();
    void loadDir(parts.join('/'));
  };

  const maskedPreview = () => maskSecrets(previewRaw());

  // Initial load on mount
  void loadDir('');

  return (
    <View class="w-80 border-l border-border bg-background flex-col p-3 gap-2">
      <View class="flex-row justify-between items-center pb-1 border-b border-border">
        <Text class="text-xs font-semibold text-foreground">{t('workspaceFiles')}</Text>
        <View class="flex-row gap-1.5">
          <View
            role="button"
            onPress={() => void loadDir(relDir())}
            class="rounded-(--radius) border border-border px-2 py-0.5"
          >
            <Text class="text-xs text-muted-foreground">{loading() ? '…' : t('refresh')}</Text>
          </View>
          <View role="button" onPress={props.onClose} class="rounded-(--radius) border border-border px-2 py-0.5">
            <Text class="text-xs text-muted-foreground">✕</Text>
          </View>
        </View>
      </View>

      <View class="flex-row justify-between items-center">
        <Text class="text-xs font-mono text-muted-foreground flex-1">/{relDir()}</Text>
        <If when={relDir() !== ''}>
          <View role="button" onPress={goUp} class="px-2 py-0.5">
            <Text class="text-xs text-foreground">↑ ..</Text>
          </View>
        </If>
      </View>

      <If when={error() !== ''}>
        <Text class="text-xs text-red-500">{error()}</Text>
      </If>

      <Scroll class="flex-1">
        <View class="gap-1 pb-2">
          <Each of={entries()}>
            {(entry) => (
              <View class="flex-row items-center justify-between rounded-(--radius) border border-border/60 px-2 py-1.5 gap-1">
                <View role="button" onPress={() => void openEntry(entry())} class="flex-1">
                  <Text class="text-xs font-mono text-foreground">
                    {entry().isDir ? `▸ ${entry().name}/` : entry().name}
                  </Text>
                </View>
                <If when={!entry().isDir && Boolean(props.onInsertMention)}>
                  <View
                    role="button"
                    onPress={() => props.onInsertMention?.(entry().name)}
                    class="rounded-(--radius) border border-border px-1.5 py-0.5"
                  >
                    <Text class="text-xs text-muted-foreground">@</Text>
                  </View>
                </If>
              </View>
            )}
          </Each>
        </View>
      </Scroll>

      <If when={previewPath() !== ''}>
        <View class="border-t border-border pt-2 gap-1.5 max-h-64">
          <View class="flex-row justify-between items-center">
            <Text class="text-xs font-mono font-semibold text-foreground">{previewPath()}</Text>
            <If when={maskedPreview().maskedCount > 0}>
              <View
                role="button"
                onPress={() => revealSecrets.set(!revealSecrets())}
                class="rounded-(--radius) border border-amber-500/60 px-2 py-0.5"
              >
                <Text class="text-xs text-amber-600">
                  {revealSecrets() ? t('hideSecrets') : `${t('revealSecrets')} (${maskedPreview().maskedCount})`}
                </Text>
              </View>
            </If>
          </View>
          <Scroll class="max-h-48 rounded-(--radius) border border-border bg-muted/20 p-2">
            <Text class="text-xs font-mono text-foreground">
              {(revealSecrets() ? previewRaw() : maskedPreview().text).slice(0, 4000)}
            </Text>
          </Scroll>
        </View>
      </If>
    </View>
  );
}
