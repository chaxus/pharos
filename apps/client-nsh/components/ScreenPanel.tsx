/**
 * Remote Screen escape-hatch panel (WebRTC DataChannel over E2E-sealed vNext signaling).
 *
 * Pixels never enter the Durable Object; targets without RTCPeerConnection surface a
 * clear status instead of hanging.
 */
import { Image, signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import type { DeviceRequest, DeviceResponse, DeviceSummary } from '../lib/control';
import { t } from '../lib/i18n';
import { clientHello, mediaRequest, openVnextClient, parseVnextFrame, sendEnvelope, SESSION_ID } from '../lib/vnext';
import { mediaSignal, ScreenSession, webrtcAvailable, type JpegFrame } from '../lib/webrtc';
import { LocalTerminalsSection } from './LocalTerminalsSection';
import { RemoteCaptureSection } from './RemoteCaptureSection';

export interface ScreenPanelProps {
  relayOrigin: { (): string };
  devices?: { (): DeviceSummary[] };
  requestDevice?: (deviceId: string, req: DeviceRequest) => Promise<DeviceResponse>;
}

export function ScreenPanel(props: ScreenPanelProps) {
  const pairingToken = signal('');
  const status = signal('idle');
  const frame = signal<JpegFrame | null>(null);
  let ws: WebSocket | null = null;
  let screen: ScreenSession | null = null;
  let secret = '';

  const teardown = () => {
    void screen?.close();
    screen = null;
    ws?.close();
    ws = null;
    frame.set(null);
    status.set('idle');
  };

  const sendSealed = (envelope: { v: number; type: string; payload: unknown }) => {
    if (!ws || ws.readyState !== WebSocket.OPEN || !secret) return;
    void sendEnvelope(ws, secret, envelope);
  };

  const ensureScreen = () => {
    if (screen) return screen;
    screen = new ScreenSession({
      onIce: (ice) => {
        sendSealed(
          mediaSignal(SESSION_ID, {
            kind: 'ice',
            candidate: ice.candidate,
            sdpMid: ice.sdpMid ?? null,
            sdpMLineIndex: ice.sdpMLineIndex ?? null,
          }),
        );
      },
      onAnswer: (sdp) => {
        sendSealed(mediaSignal(SESSION_ID, { kind: 'answer', sdp }));
      },
      onFrame: (next) => {
        frame.set(next);
        status.set(`live · ${next.width}x${next.height}`);
      },
      onStatus: (note) => status.set(note),
      onError: (err) => status.set(`error · ${err}`),
    });
    return screen;
  };

  const connectScreen = () => {
    if (!webrtcAvailable()) {
      status.set('WebRTC unavailable on this target (use Web target for live screen)');
      return;
    }
    const tok = pairingToken().trim();
    if (!tok) {
      status.set('Enter the pairing token printed by `agents-host pair`');
      return;
    }
    teardown();
    secret = tok;
    status.set('connecting…');
    try {
      ws = openVnextClient({
        origin: props.relayOrigin(),
        token: tok,
        e2eSecret: tok,
        onOpen: () => {
          status.set('handshaking…');
          sendSealed(clientHello(true));
          sendSealed(mediaRequest(SESSION_ID));
        },
        onClose: () => status.set('disconnected'),
        onError: (err) => status.set(`error · ${err}`),
        onMessage: (raw) => {
          const msg = parseVnextFrame(raw);
          if (!msg) return;
          if (msg.type === 'media.unavailable') {
            status.set(String((msg.payload as { reason?: string }).reason ?? 'screen unavailable'));
            return;
          }
          if (msg.type === 'media.signal') {
            const sig = (msg.payload as { signal?: Record<string, unknown> }).signal ?? {};
            void ensureScreen().handleSignal(sig);
          }
        },
      });
    } catch (e) {
      status.set(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <View class="gap-5">
      <If when={Boolean(props.devices && props.requestDevice)}>
        <RemoteCaptureSection devices={props.devices!} requestDevice={props.requestDevice!} />
        <LocalTerminalsSection devices={props.devices!} requestDevice={props.requestDevice!} />
      </If>
      <View class="gap-3">
        <View class="gap-0.5">
          <Text class="text-base font-semibold text-foreground">{t('screenTitle')}</Text>
          <Text class="text-xs text-muted-foreground">{t('screenHint')}</Text>
        </View>

        <View class="flex-row gap-2 items-center">
          <Input
            class="flex-1 rounded-(--radius) border border-border px-3 py-2 text-xs text-foreground"
            value={pairingToken()}
            onChange={(e) => pairingToken.set(e.value)}
            placeholder="Pairing token (from agents-host pair)"
            masked
          />
          <View role="button" onPress={connectScreen} class="rounded-(--radius) bg-primary px-3 py-2">
            <Text class="text-xs font-medium text-primary-foreground">{t('connect')}</Text>
          </View>
          <View role="button" onPress={teardown} class="rounded-(--radius) border border-border px-3 py-2">
            <Text class="text-xs text-foreground">{t('stop')}</Text>
          </View>
        </View>

        <Text class="text-xs text-muted-foreground">Status: {status()}</Text>

        <If when={frame() !== null}>
          <View class="rounded-(--radius) border border-border overflow-hidden h-64">
            <Image src={frame()!.dataUrl} class="w-full h-full" />
          </View>
        </If>
      </View>
    </View>
  );
}
