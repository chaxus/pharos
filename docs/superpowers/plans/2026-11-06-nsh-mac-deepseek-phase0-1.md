# nsh Mac DeepSeek remote — Phase 0–1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a Rust macOS host that dials a Cloudflare Durable Object over outbound WSS, drives DeepSeek harness via ACP, and a minimal nsh (or interim web) client that can pair, list sessions, chat, and approve — with a screen-capture spike stubbed for Phase 2.

**Architecture:** Evolve `apps/relay-cf` with a vNext echo/pairing DO path using WebSocket Hibernation; add `apps/host-mac` (Rust) as the only user-facing device daemon; keep existing ACP→dsh behavior as the contract (Rust host may spawn a Node ACP helper in Phase 1); add `apps/client-nsh` skeleton. Do not depend on Herdr. Do not expose Claude SDK as the product path.

**Tech Stack:** Rust (host), Cloudflare Workers + Durable Objects (hibernation), existing `@agentclientprotocol/sdk` / dsh for agent turns, nsh for clients (Phase 1 may land web target first), `packages/protocol` for shared wire types where TS still speaks.

**Spec:** [`notes/proposed/architecture/2026-11-06-nsh-mac-remote-agent.md`](../../../notes/proposed/architecture/2026-11-06-nsh-mac-remote-agent.md)

## Global Constraints

- Phase 1 agent: DeepSeek harness only (ACP); no Herdr; no Claude Agent SDK product path.
- Host language: Rust; package path `apps/host-mac`.
- Relay: Cloudflare only for Phase 1; `relayUrl` configurable; Hibernation WebSocket required.
- Chat UX/semantics align with existing console (list, feed, approval owns composer).
- English in code/comments/user strings; notes remain Chinese.
- No secrets in repo; tests must not read real `~/.config/agents` keys.
- File-size ratchet (~500 lines) and existing gates still apply to TS packages touched.
- Commits only when the user asks (do not auto-commit unless requested).

## Review Focus

- Unauthenticated WSS upgrade must be rejected (expect 401/403), not an open relay.
- Hibernating DO must still deliver the next device→phone message after idle wake.
- ACP helper crash mid-turn must surface a terminal session error to the client, not hang `working` forever.
- Missing Screen Recording must yield an explicit host error code when Phase 2 opens screen (spike documents the code even if UI is later).
- `relayUrl` pointing at a non-CF host must fail clearly in Phase 1 (no silent fallback to a hardcoded workers.dev).

---

### Task 1: Relay vNext hibernation echo + auth gate

**Files:**

- Create: `apps/relay-cf/src/vnext/echo.ts` — Durable Object class `VNextEcho` with hibernation WebSockets
- Create: `apps/relay-cf/src/vnext/routes.ts` — `GET /vnext/ws` upgrade router
- Modify: `apps/relay-cf/src/index.ts` — mount `/vnext/*`
- Modify: `apps/relay-cf/wrangler.jsonc` (or local equivalent) — bind `VNEXT_ECHO`
- Create: `apps/relay-cf/test/vnext-echo.test.ts`

**Interfaces:**

- Consumes: existing `AGENTS_KEY` / auth helpers from `apps/relay-cf/src/auth.ts`
- Produces: `VNextEcho` DO; route `GET /vnext/ws?role=device|client` requiring shared key (header or query as existing socket auth does)

- [x] **Step 1–4: Done** — `VNextEcho` + `/vnext/ws` auth + fan-out; tests green (169 relay tests)

- [ ] **Step 5: Commit only if user requested**

---

### Task 2: Rust host scaffold + WSS client to `/vnext/ws`

**Files:**

- Create: `apps/host-mac/Cargo.toml`, `apps/host-mac/src/main.rs`, `apps/host-mac/src/relay.rs`, `apps/host-mac/README.md`
- Create: `apps/host-mac/tests/relay_smoke.rs` (or `src/relay.rs` unit tests with `wiremock` / ignored integration)

**Interfaces:**

- Consumes: `VNEXT_WS_URL`, `AGENTS_KEY` from env or `~/.config/agents/config.json` fields `url`/`key` (read-only; never log key)
- Produces: `async fn connect_relay(url: &str, key: &str, role: Role) -> Result<RelayConn>`; CLI `agents-host relay-ping` sends `ping` and prints `pong` when echoed

- [x] **Step 1–3: Done** — `apps/host-mac` + `relay-ping` + `vnext_ws_url` unit tests

- [ ] **Step 4: Manual check** against `wrangler dev` (needs local `.dev.vars`)

- [ ] **Step 5: Commit only if user requested**

---

### Task 3: Pairing token + E2E plaintext refusal flag (control-plane stub)

**Files:**

- Modify: `apps/relay-cf/src/vnext/echo.ts` → rename/evolve toward `apps/relay-cf/src/vnext/hub.ts` if echo outgrows; keep ≤500 lines
- Create: `packages/protocol/src/vnext.ts` — `VNextHello`, `VNextPair`, frame envelope `{ v: 1, type: string, payload: unknown }`
- Test: `apps/relay-cf/test/vnext-pair.test.ts`

**Interfaces:**

- Produces: `type VNextEnvelope = { v: 1; type: string; payload: unknown }`; pairing creates DO id from `sha256(token)` hex prefix

- [x] **Step 1–3: Done** — `token=` → SHA-256 room; `test/vnext-pair.test.ts`; `packages/protocol/src/vnext.ts`

---

### Task 4: ACP→dsh bridge from Rust host (Node helper OK)

**Files:**

- Create: `apps/host-mac/helpers/acp-bridge/package.json` + `src/index.ts` — thin wrapper calling same shapes as `apps/cli/src/acp.ts` (`enqueue` / `decide` / `stop`) over stdin/stdout JSON lines **or** spawn existing CLI entry with a `bridge` subcommand
- Prefer: extract shared launch from `apps/cli/src/acp.ts` only if needed; do not fork behavior
- Modify: `apps/host-mac/src/acp_bridge.rs` — spawn helper, send `{op:"enqueue",…}`, forward events to relay as `VNextEnvelope`

**Interfaces:**

- Consumes: harness config `harnesses.dsh` from device config
- Produces: host methods `start_session(cwd, prompt)`, `decide(id, allow)`, `stop(session)`

- [x] **Step 1–3: Done** — `apps/cli` NDJSON bridge + vitest; `agents-host acp-smoke`; README notes dsh

---

### Task 5: Minimal client — nsh web or interim TS page consuming vNext

**Files:**

- Create: `apps/client-nsh/` via `nsh init` (ts template) with screens: Pair, SessionList, SessionChat (approval banner)
- Or interim: `apps/relay-cf/web/vnext-app.ts` mount if nsh init blocked — must still live under plan to migrate to `apps/client-nsh`

**Interfaces:**

- Consumes: same `VNextEnvelope` types (generate TS from protocol package)
- Produces: UI that can pair with code, show sessions, send chat text, send decide

- [x] **Step 1–2: Done** — `apps/client-nsh` pair/connect/echo UI; cookie auth for browser WS

- [x] **Step 3: Approval button sends `decide` envelope** — nsh Allow/Deny → `session.decide`; host `session-run` fans ACP events

---

### Task 6: ScreenCaptureKit spike (no phone yet)

**Files:**

- Create: `apps/host-mac/src/screen_spike.rs` — capture one frame to `/tmp/agents-host-spike.png` when feature flag / subcommand `screen-spike`
- Document TCC requirements in README

- [x] **Step 1: Subcommand writes a PNG on developer Mac with Screen Recording granted** — verified `agents-host screen-spike` → PNG

- [x] **Step 2: Without permission, exit non-zero with stderr `screen_recording_denied`** — stable token in `screen_spike.rs`

---

### Task 7: Spec + note hygiene

**Files:**

- Modify: design note open questions → mark Phase 0–1 tasks started
- Keep `Status: proposed` until Phase 1 acceptance criteria 1–3 land, then `git mv` to `implemented/`

- [x] **Step 1: Update note with media spike decision when Task 6/media choice lands** — **WebRTC** locked (see architecture note §5.2 / §14)

---

## Later phases (not in this plan)

- Phase 2: full remote screen path (WebRTC vs tunnel lock), nsh mobile targets
- Phase 3: LAN direct, push, multi-device
- Phase 4: remove Claude SDK path, bilingual README

## Execution

User asked to continue implementation after spec approval → **Native** execution in this session (implement tasks here; whole-branch review when Phase 0–1 vertical slice works).
