/**
 * agents-client — nsh shell for the phone/desktop/web console.
 *
 * Phase 0/1: pair to a relay room, enqueue prompts, render session.event frames,
 * and answer permission requests with session.decide.
 */
import { mount, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  clientHello,
  formatSessionFrame,
  loginWithKey,
  openVnextClient,
  parseVnextFrame,
  sessionDecide,
  sessionEnqueue,
  sessionStop,
  SESSION_ID,
} from "./lib/vnext";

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
  let socket: WebSocket | null = null;

  const push = (line: string) => {
    log.update((rows) => [...rows.slice(-80), line]);
  };

  const onFrame = (text: string) => {
    const frame = parseVnextFrame(text);
    if (!frame) {
      push(`← ${text}`);
      return;
    }
    if (frame.type === "vnext.hello") {
      const e2e = Boolean((frame.payload as { e2e?: boolean }).e2e);
      plane.set(e2e ? "E2E" : "plaintext (Phase 1 stub)");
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
    if (frame.type === "session.event") {
      const event = (frame.payload as { event?: Record<string, unknown> }).event;
      push(formatSessionFrame(event));
      if (event && event.kind === "permission") {
        const req = event.req as { requestId?: string; tool?: string; summary?: string } | undefined;
        if (req?.requestId) {
          pending.set({
            requestId: req.requestId,
            tool: String(req.tool ?? "tool"),
            summary: String(req.summary ?? ""),
          });
        }
      }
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
      socket?.close();
      pending.set(null);
      sessions.set([]);
      plane.set("—");
      socket = openVnextClient({
        origin: origin(),
        token: token() || undefined,
        onOpen: () => {
          status.set("connected");
          socket?.send(JSON.stringify(clientHello(false)));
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
    const text = draft().trim();
    if (!text || !socket || socket.readyState !== WebSocket.OPEN) return;
    const sid = activeSession();
    const envelope = sessionEnqueue(sid, text);
    socket.send(JSON.stringify(envelope));
    push(`→ ${text}`);
    draft.set("");
  };

  const decide = (allow: boolean) => {
    const p = pending();
    if (!p || !socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(sessionDecide(activeSession(), p.requestId, allow)));
    push(allow ? `→ allow ${p.tool}` : `→ deny ${p.tool}`);
    pending.set(null);
  };

  const stop = () => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(sessionStop(activeSession())));
    push("→ stop");
    pending.set(null);
  };

  return (
    <View class="flex-1 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] px-4 gap-3 bg-background">
      <Text class="text-2xl font-semibold text-foreground mt-4">agents</Text>
      <Text class="text-sm text-muted-foreground">DeepSeek control plane · vNext</Text>

      <Field label="Relay" value={origin} placeholder="http://127.0.0.1:8787" />
      <Field label="Key" value={key} placeholder="AGENTS_KEY" masked />
      <Field label="Pairing token" value={token} placeholder="optional (else room=echo)" />

      <View class="flex-row gap-2">
        <Btn label="Connect" onPress={connect} />
        <Btn label="Stop" onPress={stop} />
        <Btn
          label="Disconnect"
          onPress={() => {
            socket?.close();
            socket = null;
            status.set("disconnected");
            pending.set(null);
            sessions.set([]);
          }}
        />
      </View>

      <Text class="text-sm text-foreground">Status: {status()}</Text>
      <Text class="text-xs text-muted-foreground">Control plane: {plane()}</Text>

      <View class="rounded-(--radius) border border-border p-2 gap-1">
        <Text class="text-xs text-muted-foreground">Sessions</Text>
        <If when={sessions().length === 0} else={<SessionList rows={sessions} active={activeSession} />}>
          <Text class="text-sm text-muted-foreground">Waiting for session.ready from the host…</Text>
        </If>
      </View>

      <If when={pending() !== null}>
        <View class="rounded-(--radius) border border-border p-3 gap-2">
          <Text class="text-sm text-foreground font-medium">
            Allow {pending()?.tool}?
          </Text>
          <Text class="text-xs text-muted-foreground">{pending()?.summary}</Text>
          <View class="flex-row gap-2">
            <Btn label="Allow" onPress={() => decide(true)} />
            <Btn label="Deny" onPress={() => decide(false)} />
          </View>
        </View>
      </If>

      <View class="flex-1 rounded-(--radius) border border-border p-2 gap-1">
        <If when={log().length === 0} else={<LogLines rows={log} />}>
          <Text class="text-muted-foreground text-sm">No frames yet.</Text>
        </If>
      </View>

      <View class="flex-row gap-2 mb-4 items-center">
        <Input
          class="flex-1 rounded-(--radius) border border-border px-3 py-2 text-foreground"
          value={draft()}
          onChange={(e) => draft.set(e.value)}
          placeholder="Message the agent"
        />
        <Btn label="Send" onPress={send} />
      </View>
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
