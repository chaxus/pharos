# agents-client (nsh)

Multi-platform console shell (iOS / Android / desktop / web) for the agents control plane.

Phase 0/1: login + connect to `/vnext/ws` as `client`, show echo/session frames. Chat and approvals will align with the existing ranui console.

```bash
# typecheck / headless UI test
nsh check apps/client-nsh
nsh test apps/client-nsh

# native window (default host)
nsh run apps/client-nsh

# browser
nsh run apps/client-nsh --target web
```

Against a local relay:

1. `pnpm --filter @agents/relay-cf dev`
2. `cargo run --manifest-path apps/host-mac/Cargo.toml -- session-run` (same `AGENTS_KEY`)
3. `nsh run apps/client-nsh --target web` — Connect, send a prompt

The shell sends sealed `session.*` / `media.request` / `media.signal` (AES-256-GCM). Pending approvals **replace** the composer. Pairing token is the E2E key (WS uses `room=<hash>` only). **Screen** (web target): accept host SDP offer, exchange ICE, render JPEG frames from DataChannel `screen`. Native targets without `RTCPeerConnection` surface a clear status instead of hanging.
