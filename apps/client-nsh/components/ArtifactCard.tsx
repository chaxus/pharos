/**
 * Sandboxed Claude-Artifacts-style interactive UI card (`WebView` with `allowNavigation={[]}`).
 * Supports live preview, source code inspection, and `window.pharosSend(text)` callbacks
 * that send interactive button/form actions straight back to the running agent.
 */
import { signal, Text, View, WebView } from 'nsh';
import { buildArtifactDocument, type ExtractedArtifact } from '../lib/artifacts';

export interface ArtifactCardProps {
  artifact: ExtractedArtifact;
  onSendAction?: (prompt: string) => void;
}

export function ArtifactCard(props: ArtifactCardProps) {
  const mode = signal<'preview' | 'code'>('preview');
  const expanded = signal(false);

  const handleMessage = (ev: { data?: string }) => {
    if (!ev.data || !props.onSendAction) return;
    try {
      const parsed = JSON.parse(ev.data) as { type?: string; text?: string };
      if (parsed.type === 'pharos.send' && parsed.text?.trim()) {
        props.onSendAction(parsed.text.trim());
      }
    } catch {
      /* ignore non-JSON messages */
    }
  };

  return (
    <View class="rounded-xl border border-border bg-card/50 overflow-hidden mt-2">
      <View class="flex-row justify-between items-center px-3 py-2 border-b border-border bg-muted/30">
        <View class="flex-row items-center gap-1.5">
          <Text class="text-xs font-semibold text-foreground">✦ {props.artifact.title}</Text>
          <Text class="text-[10px] font-mono uppercase text-muted-foreground">{props.artifact.kind}</Text>
        </View>
        <View class="flex-row gap-1.5">
          <View
            role="button"
            onPress={() => mode.set(mode() === 'preview' ? 'code' : 'preview')}
            class="rounded-md border border-border bg-background px-2 py-0.5"
          >
            <Text class="text-[11px] text-foreground">{mode() === 'preview' ? 'Code' : 'Preview'}</Text>
          </View>
          <View
            role="button"
            onPress={() => expanded.set(!expanded())}
            class="rounded-md border border-border bg-background px-2 py-0.5"
          >
            <Text class="text-[11px] text-foreground">{expanded() ? 'Compact' : 'Expand'}</Text>
          </View>
        </View>
      </View>

      <If when={mode() === 'preview'}>
        <View class={expanded() ? 'h-96 bg-white' : 'h-64 bg-white'}>
          <WebView
            html={buildArtifactDocument(props.artifact)}
            allowNavigation={[]}
            onMessage={handleMessage}
            class="flex-1"
          />
        </View>
      </If>

      <If when={mode() === 'code'}>
        <View class="p-3 bg-muted/20">
          <Text class="text-[11px] font-mono text-foreground">{props.artifact.code}</Text>
        </View>
      </If>
    </View>
  );
}
