# 2026-12-06 6-platform Pharos nsh client, Cursor harness, built-in sub-accounts, root console & `agents open` magic login

## Background

Pharos needed to evolve from a single-platform web console (`apps/relay-cf/web`) driving Claude Code into a full 6-platform control plane (Web, macOS, Windows, Linux, iOS, Android) adopting `noop`'s IM-first autonomous workflow, `deepseek-harness`'s streaming ergonomics, multi-harness support (`cursor-agent` + generic ACP), zero-SSO built-in multi-account isolation, and zero-typing sign-in (`agents open` one-time magic links + QR codes).

Prior design context: [`notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md`](../notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md) and [`notes/implemented/feature/2026-12-06-nsh-multiplatform-control-plane.md`](../notes/implemented/feature/2026-12-06-nsh-multiplatform-control-plane.md).

## Thinking

| Option                                                                        | Verdict                                   | Reason                                                                                                                                                        |
| ----------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep outbound WSS + DO Hibernation vs. switch to `noop` HTTPS file sync       | **Chosen: outbound WSS + DO Hibernation** | Preserves sub-millisecond streaming, mid-turn SDK `canUseTool` callbacks, and local=remote permissions while keeping idle cost near zero.                     |
| Single `longbridge/nsh` codebase for 6 targets vs. separate native clients    | **Chosen: `nsh` 0.8.1**                   | One TypeScript/JSX codebase ships to Web, macOS, Windows, Linux, iOS, and Android with native `TextView` streaming Markdown and `DiffView`.                   |
| Drop multi-account vs. keep & add zero-SSO built-in `phk_…` sub-accounts      | **Chosen: keep + built-in `phk_…`**       | Preserves per-tenant DO hard sharding (`u:<userId>`) and lets an owner create revocable sub-accounts without deploying an external SSO server.                |
| Separate `/` landing page + `/app` console vs. `noop`-style console-first `/` | **Chosen: console-first `/`**             | Eliminates extra path confusion; every deployment stays private (`noindex`, `Disallow: /`) while `/app` and `/link` remain compatible aliases.                |
| Put raw `AGENTS_KEY` in QR/URL vs. 60s single-use `phm_…` magic code          | **Chosen: 60s single-use `phm_…` code**   | Stored only as SHA-256 in `Directory` DO, atomically consumed once, rate-limited on failure; never leaks long-lived keys into browser history or screenshots. |
| Email OTP vs. `agents open` magic link + future Passkey                       | **Chosen: `agents open` first**           | Zero third-party email provider required; 1-second phone QR scan or browser auto-open.                                                                        |

## What we did

### Relay (`apps/relay-cf`)

- `src/auth.ts`: Added `Authorization: Bearer <v1.session>` verification through the same signed-session verifiers (never accepts raw `AGENTS_KEY`).
- `src/directory.ts` & `src/accounts.ts`:
  - Added `account_keys` table + `createSubAccount` / `listSubAccounts` / `identifyAccountKey` (`phk_…`, SHA-256 hashed, `MAX_USERS` capped, tombstoned on delete).
  - Added `magic_logins` table + `createMagicLogin` / `redeemMagicLogin` (`phm_…`, 60s TTL, atomic single-use redemption).
- `src/api.ts`: Added Owner-only `GET / POST / DELETE /api/accounts` handlers (`403` for non-owners, `cache-control: no-store`).
- `src/index.ts` & `src/site-meta.ts`:
  - Added `POST /api/login/magic` and `POST /api/login/redeem`, plus `GET /api/me?info=1` and revoked sub-account checks on `/api/me` and `/ws`.
  - Switched `/`, `/app`, `/app/`, and `/link` to serve the `noindex` Pharos client directly; `robots.txt` always returns `Disallow: /` and `/sitemap.xml` returns `404`.
  - Stripped `Authorization` headers before forwarding to Hub DO or `/p/` preview tunnels; added loopback-only dev CORS.
- `scripts/stage-nsh-web.mjs`, `bin/deploy.sh`, `wrangler.jsonc`: Staged `nsh` Web output into `public/app/` with `<base href="/app/">`, `noindex`, `public/_headers` immutable cache, and `run_worker_first` static exclusions.
- `test/subaccounts.test.ts`, `test/magic-login.test.ts`, `test/auth.test.ts`, `test/site.test.ts`: Added unit & integration tests covering Bearer sessions, sub-account isolation & revocation, one-time magic code replay rejection, and console-first root routing.

### Protocol & Device CLI (`packages/protocol`, `apps/cli`)

- `packages/protocol/src/control.ts`: Added `FsEntry`, `fs.list`, and `fs.read` device queries.
- `apps/cli/src/cursor.ts`: Added native `cursor-agent` adapter (`-p --trust --output-format stream-json --stream-partial-output --resume`, never `--yolo`/`-f`) with semantic tool summaries and diff forwarding.
- `apps/cli/src/harness-registry.ts`: Unified Claude SDK, auto-detected `cursor-agent`, and configured ACP harnesses behind a pluggable registry (slimming `apps/cli/src/index.ts` under 500 lines).
- `apps/cli/src/spill.ts` & `src/device-query.ts`: Spilled tool outputs > 4,000 chars to bounded `~/.config/agents/spill/` (60-file cap) with head+tail wire summaries and `realpathSync`-confined `fs.list` / `fs.read`.
- `apps/cli/src/open.ts` & `src/cli.ts`: Added `agents open [--no-browser]` using zero-dep `uqr` to print a compact Unicode QR code + 60s one-time URL and launch the browser when interactive.

### 6-Platform Client (`apps/client-nsh`)

- `lib/app-store.ts`, `lib/control.ts`, `lib/control-types.ts`, `lib/relay-api.ts`: Re-exported wire types directly from `packages/protocol`, added 25s/10s WebSocket heartbeat, `UrlScheme.url()` origin detection inside `nsh`'s QuickJS WASM sandbox, same-origin Cookie auto-login, `booting` splash (no login-form flash), and automatic `?magic=phm_…` / `pharos://magic` redemption.
- `lib/turns.ts`, `lib/secret-mask.ts`, `lib/input-trigger.ts`, `lib/deeplink.ts`, `lib/i18n.ts`: Built `deepseek-harness`-style collapsible process blocks, changed-files & unified diff detection, turn duration/token/cache metrics, client-side API-key/Bearer/`.env` redaction, dynamic `/` & `@` completion, and EN/ZH copy.
- `components/*`: Built `Sidebar`, `SessionView`, `ProcessBlock`, `PlanBar`, `WorkspaceDrawer`, `QuickChatBar`, `NeedsYouPanel`, `FleetPanel`, `UsageLogsPanel`, `ScreenPanel`, `AccessPanel`, and centered minimalist `LoginPanel` (hides Relay URL on same-origin Web).
- `.github/workflows/release-clients.yml` & root `package.json`: Added 6-platform packaging scripts and release workflow on `v*` tags.

## Problems

- **`globalThis.location` unavailable inside `nsh` Web WASM sandbox**: Caused deployed Web client to default to `http://127.0.0.1:8787` and skip `/api/me` auto-login. **Fix**: Detected origin via `UrlScheme.url()` in `lib/relay-api.ts` and `lib/app-store.ts`.
- **Login form flashed before Cookie auto-login completed**: `connState` started as `'disconnected'`. **Fix**: Added `booting` signal initialized from `initialLoc !== null` to show a clean splash until session check/WS settles.
- **Static signal capture inside `nsh` `<Each>` callbacks**: Chips and list items did not re-render on state change. **Fix**: Read all signals inline inside JSX expressions.
- **500-line file-size gate (`verify-file-size.mjs`)**: Triggered on `.nsh/` generated `.d.ts` and large files. **Fix**: Excluded `.nsh/` and `.test.tsx` in `verify-file-size.mjs`, split `App.tsx` / `app-store.ts`, `control.ts` / `control-types.ts`, and `index.ts` / `harness-registry.ts`.
- **Cloudflare edge propagation right after deploy**: First `readback` hit cached `/robots.txt` for ~2s; immediate re-run passed 8/8.

## Verification

- `pnpm check` (`typecheck`, `oxlint . --deny-warnings`, `prettier --check`, `verify-notes`, `verify-md-links`, `verify-doc-pairing`, `verify-file-size`, Relay / CLI / Fleet tests): all passed (exit 0).
- `nsh check apps/client-nsh` & `nsh test apps/client-nsh`: all tests passed (exit 0).
- `pnpm --filter @agents/relay-cf run deploy` + `pnpm readback <live-url>`: 8/8 passed.

## Leftovers

- Phase 2 sign-in UX: WebAuthn Passkey (Face ID / Touch ID) backed by `Directory` DO public keys.
- Native mobile QR scanner button (`pharos://magic?origin=…&code=…`) on iOS/Android first-run screen.
- Optional containerized cloud sandbox device (`agents-cli` in Docker / Cloudflare Sandbox) joining the same outbound relay.
