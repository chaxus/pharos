/**
 * agents-client — nsh shell for the phone/desktop/web console.
 *
 * Chat / approval UX mirrors the ranui console: when a permission is pending the
 * approval panel owns the composer and the text input is hidden.
 */
import { Image, mount, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  clientHello,
  formatSessionFrame,
  loginWithKey,
  mediaRequest,
  openVnextClient,
  parseVnextFrame,
  sendEnvelope,
  sessionDecide,
  sessionEnqueue,
  sessionStop,
  SESSION_ID,
} from "./lib/vnext";
import { mediaSignal, ScreenSession, webrtcAvailable, type JpegFrame } from "./lib/webrtc";

type Pending = { requestId: string; tool: string; summary: string } | null;
type SessionRow = { sessionId: string; harness: string };

function App() {
  const origin = signal("http://127.0.0.1:8787");
  const key = signal("");
  const token = signal("");
  const status = signal("disconnected");
  const log = signal<string[]>([]);
  const draft = signal("");
  const pending = signal<Pending>(null);
  const sessions = signal<SessionRow[]>([]);
  const activeSession = signal(SESSION_ID);
  const plane = signal("—");
  const mediaNote = signal("");
  const screenFrame = signal<JpegFrame | null>(null);
  let socket: WebSocket | null = null;
  let e2eSecret = "";
  let screen: ScreenSession | null = null;

  const sendApp = async (envelope: { v: number; type: string; payload: unknown }) => {
    if (!socket || socket.readyState !== WebSocket.OPEN || !e2eSecret) return;
    await sendEnvelope(socket, e2eSecret, envelope);
  };

  const push = (line: string) => {
    log.update((rows) => [...rows.slice(-80), line]);
  };

  const ensureScreen = () => {
    if (screen) return screen;
    screen = new ScreenSession({
      onIce: (ice) => {
        void sendApp(
          mediaSignal(activeSession(), {
            kind: "ice",
            candidate: ice.candidate,
            sdpMid: ice.sdpMid ?? null,
            sdpMLineIndex: ice.sdpMLineIndex ?? null,
          }),
        );
      },
      onAnswer: (sdp) => {
        void sendApp(mediaSignal(activeSession(), { kind: "answer", sdp }));
        push("→ answer");
      },
      onFrame: (frame) => {
        screenFrame.set(frame);
        mediaNote.set(`frame ${frame.width}x${frame.height}`);
      },
      onStatus: (note) => {
        mediaNote.set(note);
        push(`screen · ${note}`);
      },
      onError: (err) => {
        mediaNote.set(err);
        push(`screen · err ${err}`);
      },
    });
    return screen;
  };

  const onFrame = (text: string) => {
    const frame = parseVnextFrame(text);
    if (!frame) {
      push(`← ${text}`);
      return;
    }
    if (frame.type === "vnext.hello") {
      const e2e = Boolean((frame.payload as { e2e?: boolean }).e2e);
      plane.set(e2e ? "E2E (AES-256-GCM)" : "plaintext");
      push(`hello · ${e2e ? "e2e" : "plaintext"}`);
      return;
    }
    if (frame.type === "session.ready") {
      const payload = frame.payload as { sessionId?: string; harness?: string };
      const sessionId = String(payload.sessionId ?? SESSION_ID);
      const harness = String(payload.harness ?? "host");
      sessions.update((rows) => {
        const next = rows.filter((r) => r.sessionId !== sessionId);
        next.push({ sessionId, harness });
        return next;
      });
      activeSession.set(sessionId);
      push(`ready · ${harness} · ${sessionId}`);
      return;
    }
    if (frame.type === "media.unavailable") {
      const reason = String((frame.payload as { reason?: string }).reason ?? "unavailable");
      mediaNote.set(reason);
      push(`screen · ${reason}`);
      return;
    }
    if (frame.type === "media.signal") {
      const signal = (frame.payload as { signal?: Record<string, unknown> }).signal ?? {};
      if (!webrtcAvailable()) {
        mediaNote.set("WebRTC unavailable on this target");
        push("screen · WebRTC unavailable");
        return;
      }
      void ensureScreen().handleSignal(signal);
      return;
    }
    if (frame.type === "session.event") {
      const event = (frame.payload as { event?: Record<string, unknown> }).event;
      if (event && event.kind === "permission") {
        const req = event.req as { requestId?: string; tool?: string; summary?: string } | undefined;
        if (req?.requestId) {
          pending.set({
            requestId: req.requestId,
            tool: String(req.tool ?? "tool"),
            summary: String(req.summary ?? ""),
          });
        }
        // Pending approvals own the composer — no duplicate feed row (matches console).
        return;
      }
      push(formatSessionFrame(event));
      if (event && (event.kind === "decision" || event.kind === "result")) {
        pending.set(null);
      }
      return;
    }
    push(`← ${frame.type}`);
  };

  const connect = async () => {
    try {
      status.set("logging in…");
      await loginWithKey(origin(), key());
      status.set("connecting…");
      teardownScreen();
      socket?.close();
      pending.set(null);
      sessions.set([]);
      plane.set("—");
      mediaNote.set("");
      // Pairing token is the E2E secret; echo smoke falls back to the login key
      // (Worker also has that key — true E2E against the relay needs a pairing token).
      e2eSecret = (token().trim() || key().trim());
      if (!e2eSecret) throw new Error("key or pairing token required for E2E");
      socket = openVnextClient({
        origin: origin(),
        token: token() || undefined,
        e2eSecret,
        onOpen: () => {
          status.set("connected");
          void sendEnvelope(socket!, e2eSecret, clientHello(true));
        },
        onClose: () => status.set("disconnected"),
        onError: (err) => {
          status.set("error");
          push(err);
        },
        onMessage: onFrame,
      });
    } catch (e) {
      status.set("error");
      push(e instanceof Error ? e.message : String(e));
    }
  };

  const send = () => {
    if (pending()) return;
    const text = draft().trim();
    if (!text || !socket || socket.readyState !== WebSocket.OPEN) return;
    void sendApp(sessionEnqueue(activeSession(), text));
    push(`→ ${text}`);
    draft.set("");
  };

  const decide = (allow: boolean) => {
    const p = pending();
    if (!p || !socket || socket.readyState !== WebSocket.OPEN) return;
    void sendApp(sessionDecide(activeSession(), p.requestId, allow));
    push(allow ? `✓ Allowed · ${p.summary || p.tool}` : `✕ Denied · ${p.summary || p.tool}`);
    pending.set(null);
  };

  const stop = () => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    void sendApp(sessionStop(activeSession()));
    push("→ stop");
    pending.set(null);
  };

  const requestScreen = () => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    if (!webrtcAvailable()) {
      mediaNote.set("WebRTC unavailable on this target — use --target web");
      push("screen · WebRTC unavailable");
      return;
    }
    mediaNote.set("requesting…");
    screenFrame.set(null);
    void sendApp(mediaRequest(activeSession()));
    push("→ media.request");
  };

  const teardownScreen = () => {
    void screen?.close();
    screen = null;
    screenFrame.set(null);
  };

  return (
    <View class="flex-1 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] px-4 gap-3 bg-background">
      <Text class="text-2xl font-semibold text-foreground mt-4">agents</Text>
      <Text class="text-sm text-muted-foreground">DeepSeek control plane · vNext</Text>

      <Field label="Relay" value={origin} placeholder="http://127.0.0.1:8787" />
      <Field label="Key" value={key} placeholder="AGENTS_KEY" masked />
      <Field label="Pairing token" value={token} placeholder="optional (else room=echo)" />

      <View class="flex-row gap-2 flex-wrap">
        <Btn label="Connect" onPress={connect} />
        <Btn label="Stop" onPress={stop} />
        <Btn label="Screen" onPress={requestScreen} />
        <Btn
          label="Disconnect"
          onPress={() => {
            teardownScreen();
            socket?.close();
            socket = null;
            status.set("disconnected");
            pending.set(null);
            sessions.set([]);
            mediaNote.set("");
          }}
        />
      </View>

      <Text class="text-sm text-foreground">Status: {status()}</Text>
      <Text class="text-xs text-muted-foreground">Control plane: {plane()}</Text>
      <If when={mediaNote() !== ""}>
        <Text class="text-xs text-muted-foreground">Screen: {mediaNote()}</Text>
      </If>
      <If when={screenFrame() !== null}>
        <View class="rounded-(--radius) border border-border overflow-hidden h-48">
          <Image src={screenFrame()!.dataUrl} class="w-full h-full" />
        </View>
      </If>

      <View class="rounded-(--radius) border border-border p-2 gap-1">
        <Text class="text-xs text-muted-foreground">Sessions</Text>
        <If when={sessions().length === 0} else={<SessionList rows={sessions} active={activeSession} />}>
          <Text class="text-sm text-muted-foreground">Waiting for session.ready from the host…</Text>
        </If>
      </View>

      <View class="flex-1 rounded-(--radius) border border-border p-2 gap-1">
        <If when={log().length === 0} else={<LogLines rows={log} />}>
          <Text class="text-muted-foreground text-sm">No frames yet.</Text>
        </If>
      </View>

      {/* Composer region: approval takes over the input, same as the ranui console. */}
      <View class="mb-4 gap-2">
        <If when={pending() !== null} else={<Composer draft={draft} onSend={send} />}>
          <View class="rounded-(--radius) border-2 border-amber-500 bg-amber-500/10 p-3 gap-2">
            <Text class="text-sm text-foreground font-semibold">
              Approve {pending()?.tool}?
            </Text>
            <Text class="text-xs text-foreground font-mono">
              {pending()?.summary}
            </Text>
            <View class="flex-row gap-2 justify-end">
              <Btn label="Deny" onPress={() => decide(false)} />
              <Btn label="Allow" onPress={() => decide(true)} />
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}

function Composer(props: {
  draft: { (): string; set: (v: string) => void };
  onSend: () => void;
}) {
  return (
    <View class="flex-row gap-2 items-center">
      <Input
        class="flex-1 rounded-(--radius) border border-border px-3 py-2 text-foreground"
        value={props.draft()}
        onChange={(e) => props.draft.set(e.value)}
        placeholder="Continue the conversation…"
      />
      <Btn label="Send" onPress={props.onSend} />
    </View>
  );
}

function LogLines(props: { rows: { (): string[] } }) {
  return (
    <Each of={props.rows()}>
      {(line) => <Text class="text-xs text-foreground font-mono">{line()}</Text>}
    </Each>
  );
}

function SessionList(props: {
  rows: { (): SessionRow[] };
  active: { (): string; set: (v: string) => void };
}) {
  return (
    <Each of={props.rows()}>
      {(row) => (
        <View
          onPress={() => props.active.set(row().sessionId)}
          role="button"
          class="flex-row justify-between py-1"
        >
          <Text class="text-sm text-foreground">
            {row().harness} · {row().sessionId}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {props.active() === row().sessionId ? "active" : "select"}
          </Text>
        </View>
      )}
    </Each>
  );
}

function Field(props: {
  label: string;
  value: { (): string; set: (v: string) => void };
  placeholder?: string;
  masked?: boolean;
}) {
  return (
    <View class="gap-1">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Input
        class="rounded-(--radius) border border-border px-3 py-2 text-foreground"
        value={props.value()}
        onChange={(e) => props.value.set(e.value)}
        placeholder={props.placeholder}
        masked={props.masked}
      />
    </View>
  );
}

function Btn(props: { label: string; onPress: () => void }) {
  return (
    <View
      onPress={props.onPress}
      role="button"
      class="rounded-(--radius) bg-primary px-4 py-2 active:bg-primary/90"
    >
      <Text class="text-primary-foreground text-sm font-medium">{props.label}</Text>
    </View>
  );
}

mount(App);
