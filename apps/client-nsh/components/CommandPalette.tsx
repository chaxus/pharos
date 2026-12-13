/**
 * Global Command Palette (`⌘K` / `Ctrl+K` or Sidebar search button):
 * Instantly search and jump to any session on any machine, start a new chat,
 * or switch directly to Fleet / Usage / Screen / Access panels.
 */
import { signal, Text, View, Scroll } from 'nsh';
import { Input } from 'nsh/base';
import type { DeviceSummary } from '../lib/control';
import type { MainPane } from './Sidebar';

export interface CommandPaletteProps {
  open: { (): boolean };
  devices: { (): DeviceSummary[] };
  onClose: () => void;
  onNewChat: () => void;
  onSelectPane: (pane: MainPane) => void;
  onSelectSession: (deviceId: string, sessionId: string) => void;
}

interface PaletteEntry {
  id: string;
  label: string;
  meta: string;
  run: () => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const query = signal('');

  const close = () => {
    query.set('');
    props.onClose();
  };

  const entries = (): PaletteEntry[] => {
    const q = query().trim().toLowerCase();
    const list: PaletteEntry[] = [
      {
        id: 'act:new',
        label: '+ New Chat',
        meta: 'Action',
        run: () => {
          close();
          props.onNewChat();
        },
      },
      {
        id: 'act:fleet',
        label: '◈ Fleet & Scheduled Tasks',
        meta: 'Panel',
        run: () => {
          close();
          props.onSelectPane('fleet');
        },
      },
      {
        id: 'act:usage',
        label: '◔ Token Usage & Logs',
        meta: 'Panel',
        run: () => {
          close();
          props.onSelectPane('usage');
        },
      },
      {
        id: 'act:screen',
        label: '▣ Remote Screenshot & Local Terminals',
        meta: 'Panel',
        run: () => {
          close();
          props.onSelectPane('screen');
        },
      },
      {
        id: 'act:access',
        label: '⚿ Access, Passkeys & E2E',
        meta: 'Panel',
        run: () => {
          close();
          props.onSelectPane('access');
        },
      },
    ];

    for (const dev of props.devices()) {
      for (const sess of dev.sessions) {
        list.push({
          id: `sess:${dev.id}:${sess.sessionId}`,
          label: sess.title || sess.cwd,
          meta: `${dev.name} · ${sess.harness ?? 'claude'} · ${sess.status}`,
          run: () => {
            close();
            props.onSelectSession(dev.id, sess.sessionId);
          },
        });
      }
    }

    if (!q) return list.slice(0, 14);
    return list.filter((e) => e.label.toLowerCase().includes(q) || e.meta.toLowerCase().includes(q)).slice(0, 14);
  };

  const runFirst = () => {
    const first = entries()[0];
    if (first) first.run();
  };

  return (
    <If when={props.open()}>
      <View role="button" onPress={close} class="absolute inset-0 bg-black/40 items-center pt-20 px-4 z-50">
        <View
          role="button"
          onPress={() => {}}
          class="w-full max-w-lg rounded-2xl border border-border bg-background overflow-hidden"
        >
          <View class="flex-row items-center gap-2 px-3.5 py-2.5 border-b border-border">
            <Text class="text-xs font-mono text-muted-foreground">⌘K</Text>
            <Input
              class="flex-1 text-sm text-foreground"
              value={query()}
              onChange={(e) => query.set(e.value)}
              onSubmit={runFirst}
              submitBehavior="submit"
              placeholder="Jump to session, machine, or panel…"
            />
            <View role="button" onPress={close} class="rounded-md px-1.5 py-0.5">
              <Text class="text-xs text-muted-foreground">Esc</Text>
            </View>
          </View>

          <Scroll class="max-h-80">
            <View class="p-2 gap-1">
              <If when={entries().length === 0}>
                <Text class="text-xs text-muted-foreground px-3 py-4">No matching sessions or actions.</Text>
              </If>
              <Each of={entries()}>
                {(entry) => (
                  <View
                    role="button"
                    onPress={() => entry().run()}
                    class="flex-row justify-between items-center rounded-lg px-3 py-2 gap-3"
                  >
                    <Text class="flex-1 text-xs font-medium text-foreground">{entry().label}</Text>
                    <Text class="text-[11px] font-mono text-muted-foreground">{entry().meta}</Text>
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </View>
      </View>
    </If>
  );
}
