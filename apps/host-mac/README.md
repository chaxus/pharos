# agents-host (macOS)

Rust daemon for the vNext control plane: outbound Cloudflare relay, DeepSeek harness via ACP, and (later) remote screen.

See the design note: [`notes/proposed/architecture/2026-11-06-nsh-mac-remote-agent.md`](../../notes/proposed/architecture/2026-11-06-nsh-mac-remote-agent.md).

## Phase 0

```bash
# terminal A — relay (needs AGENTS_KEY in apps/relay-cf/.dev.vars)
pnpm --filter @agents/relay-cf dev

# terminal B
export AGENTS_RELAY_URL=http://127.0.0.1:8787
export AGENTS_KEY=…   # same as .dev.vars
cargo run -p agents-host --manifest-path apps/host-mac/Cargo.toml -- relay-ping
```

Expected: prints `ping` (device → client echo in the same process).

## DeepSeek harness / ACP bridge

Agent turns go through the Node NDJSON helper `apps/cli/src/acp-bridge-main.ts` (same `AcpSessionHost` as the existing CLI), supervised by this Rust binary.

Smoke against the fake ACP fixture (no API key):

```bash
cargo run --manifest-path apps/host-mac/Cargo.toml -- acp-smoke
```

Real dsh: point the bridge `harness` at your DeepSeek Harness launch command (see `~/Desktop/deepseek-harness` and `~/.config/agents` harnesses). Do not commit API keys.

## Pairing token

```bash
cargo run --manifest-path apps/host-mac/Cargo.toml -- pair
# token=…  room=… (SHA-256 prefix)
# session-run --token <token>  connects with room=<hash> and seals frames with the token.
# Paste the same token into nsh — it is the E2E key and never goes on the WS query string.
```

Control-plane frames after `vnext.hello` are `vnext.sealed` (AES-256-GCM). Echo smoke without a pairing token derives the key from `AGENTS_KEY` (the Worker also has that key — use a pairing token for E2E against the relay).

## Session loop (ACP events → nsh)

Host a fake-ACP session and fan `session.event` frames to every client in the room. The phone sends `session.enqueue` / `session.decide`.

```bash
# terminal A — relay
pnpm --filter @agents/relay-cf dev

# terminal B — host (device role); fake ACP by default
export AGENTS_RELAY_URL=http://127.0.0.1:8787
export AGENTS_KEY=…   # same as .dev.vars
cargo run --manifest-path apps/host-mac/Cargo.toml -- session-run

# or real DeepSeek harness from ~/.config/agents/config.json
cargo run --manifest-path apps/host-mac/Cargo.toml -- session-run --harness dsh

# terminal C — nsh client
nsh run apps/client-nsh --target web
# Connect with the same key, then send a prompt (try "say text" or "ask").
```

## Permissions / screen spike

Remote screen needs **Screen Recording** (and later **Accessibility** for input). Media path is **WebRTC** (not DO tunnels): nsh **Screen** sends `media.request`; the host captures a local PNG via ScreenCaptureKit and answers `media.signal` with a **stub SDP offer** (`webrtc_pc_pending`). Pixel bytes stay on the Mac until a real PeerConnection track is wired.

```bash
cargo run --manifest-path apps/host-mac/Cargo.toml -- screen-spike
# → /tmp/agents-host-spike.png
```

If Screen Recording is denied, stderr includes the stable token `screen_recording_denied` and the process exits non-zero. Grant the permission to the terminal (or the installed host binary) in System Settings → Privacy & Security → Screen Recording.
