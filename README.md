# Pharos

[简体中文](./README.zh-CN.md) · [Architecture Deep-Dive](https://chaxus.com/notes/remote-coding-agent-architecture/)

**A quiet lighthouse over the coding agents running on your own machines — watch, steer, and approve from Web, desktop, or phone.**

Pharos combines a **real-time outbound WebSocket control plane** (Cloudflare Worker + Durable Object Hibernation) with an **autonomous fleet brain** (`@alixex/agents-fleet`) and a **6-platform client** (Web, macOS, Windows, Linux, iOS, Android via `longbridge/nsh`). Drive **Claude Code**, **Cursor Agent**, and any **ACP** harness on your own machines while keeping code, keys, full transcripts, and local permissions strictly on your hardware.

```
   Web / macOS / Windows / Linux / iOS / Android  ──►  https://<your domain or workers.dev>
                                                       │  Relay = Cloudflare Worker + Durable Objects
                                                       │  (WebSocket fan-out, tenant sharding, history, preview)
                                                       ▼
   each Mac / Linux box                           ──►  one CLI per machine (outbound WSS only —
                                                       no public IP, no open port, no VPN)
                                                       └─ HarnessRegistry: Claude SDK · cursor-agent · ACP
```

**One CLI per machine is the whole install.** No `ttyd`, no `tmux`, no Tailscale, no VPN. Every design decision is documented in [`notes/`](./notes/README.md).

## What it does

|                                 |                                                                                                                                                    |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **6-platform ADE (`nsh`)**      | One codebase for Web, macOS, Windows, Linux, iOS, and Android — 3-pane desktop Inspector (Changes/Artifacts/Files), `Cmd+K` palette, mobile drawer |
| **Multi-harness & Worktrees**   | Claude Agent SDK, native `cursor-agent` (never `--yolo`), generic ACP harnesses, isolated Git Worktrees with Verify/Self-Heal/PR/Merge/Clean       |
| **Remote = local permissions**  | Mid-turn `canUseTool` approvals straight to your phone; respects `~/.claude/settings.json` with zero bypass overrides                              |
| **Decision cards & hard gates** | Irreversible Bash (`merge`, `force-push`, `publish`) becomes a choice card; `gh repo delete` / `rm -rf /` stay locked                              |
| **Streaming UX & Artifacts**    | Collapsible execution traces, unified Diff & changed-files card, interactive HTML/SVG Artifact WebView cards, `/` & `@` triggers                   |
| **Security & E2E (optional)**   | Client-side Secret Mask, zero-dependency WebAuthn Passkeys (Face ID / Touch ID), and optional AES-256-GCM control-plane E2E encryption             |
| **Fleet, Schedules & Intake**   | Optional local team workbench (`pharos fleet-init`), routines, medic, 5-field cron schedules, `POST /api/intake` webhook & 24/7 Docker Worker      |
| **Built-in multi-account**      | Zero-SSO sub-account keys (`phk_…`, SHA-256 hashed) + RFC 8628 `pharos login` pairing + one-time `pharos open` magic link + optional SSO           |
| **Logs, tokens & escape hatch** | Authoritative local transcripts, real per-model tokens, dev-server preview proxy, `herdr`/`tmux` terminal adoption, and on-demand screenshots      |

English and Simplified Chinese, light and dark following the system.

A session dispatched remotely is an ordinary local session. On Claude, the CLI runs the Agent SDK with your `CLAUDE.md`, `~/.claude/settings.json`, permission rules, MCP servers, and slash commands, writing to the same `~/.claude/projects` transcripts. Nothing is tightened or loosened for being remote: where a local run prompts you in the terminal, a remote one puts the exact same prompt on your phone.

## Using it

Once set up, your machines stay connected in the background; open the Web console (same-origin cookie auto-login) or the native desktop/mobile app.

**Check the `Needs you` inbox.** Anything waiting on you — tool approvals or business decision cards — is collected at the top. Approve inline (recommended options highlighted) or tap into the full session.

**Start a chat or goal.** Pick a machine, pick a harness (`Claude`, `Cursor`, or any configured ACP agent), choose a project directory, and send a prompt. Toggle **Fleet goal** to wrap it as dispatcher instructions, or send a plain prompt directly.

**Read cleanly, inspect deeply.** Thinking and tool calls collapse into a single execution block (auto-expanded while running, auto-collapsed when done with duration and token/cache metrics). Modified files roll up into a **Deliverables & Changed Files** card with inline unified diffs. Open the **Files** drawer to browse workspace files and insert `@file` mentions; use `/` for slash commands (`/usage`, `/model`, `/compact`…).

**Approve commands & answer decisions.** Tool approvals pause inside `canUseTool` (30-minute timeout defaults to deny). Irreversible commands (`merge`, `force-push`, `publish`) upgrade to a choice card; unlocking applies only to that session, while destructive commands (`gh repo delete`, `rm -rf /|~`) remain hard-blocked.

**Manage accounts & devices.** Open **Access & Devices** in the sidebar to approve `agents login` pairing codes, revoke paired devices (`agt_…`), or (as Owner) mint and revoke isolated built-in sub-account keys (`phk_…`) without running an external SSO server.

**Inspect logs, tokens, and previews.** Browse complete local transcripts (even when the relay's live buffer is trimmed), spill large tool outputs (> 4,000 chars) safely to `~/.config/agents/spill/`, inspect real daily/per-model token usage, and proxy `localhost:<port>` dev servers into your browser.

## Setting it up

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chaxus/pharos/tree/main/apps/relay-cf)

Requirements: Node ≥ 23, pnpm, a Cloudflare account (free plan works — see [Cost](#what-this-costs)), and at least one local harness ([Claude Code](https://claude.com/claude-code), `cursor-agent`, or an ACP agent). For an always-on Linux VPS worker (keeps running when your laptop sleeps), see [`docker/worker/README.md`](./docker/worker/README.md).

**Recommended: one-shot bootstrap**

```bash
git clone https://github.com/chaxus/pharos.git && cd pharos
./install.sh
# Or reuse an existing relay: AGENTS_URL=https://pharos.<subdomain>.workers.dev AGENTS_KEY=… ./install.sh
```

Deploys or reuses the Worker, writes `~/.config/agents/config.json` and `vapid.json` (Web Push keys → Worker secrets), runs `fleet-init`, links `agents` into `~/.local/bin`, and installs a background service (`launchd` on macOS, `systemd --user` on Linux).

**Manual steps**

**1. Deploy the relay** (once, ~2 minutes)

```bash
pnpm install
cd apps/relay-cf
npx wrangler login
pnpm run deploy                      # → https://agents.<your-subdomain>.workers.dev
npx wrangler secret put AGENTS_KEY   # access key; openssl rand -hex 16 is a good one
```

To bind a custom domain, copy `wrangler.jsonc` to `wrangler.local.jsonc` (gitignored) and add:

```jsonc
"routes": [{ "pattern": "pharos.example.com", "custom_domain": true }],
```

then run `pnpm run deploy` again.

**CI auto-deploy (optional).** Pushing to `main` deploys the committed `wrangler.jsonc` when Actions secret `CLOUDFLARE_API_TOKEN` is set (plus optional `CLOUDFLARE_ACCOUNT_ID`, `AGENTS_KEY`, and variable `AGENTS_READBACK_URL`). See [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml).

**2. Connect each machine**

```bash
npm i -g @alixex/agents-cli
agents           # prompts once for relay URL + key, saves ~/.config/agents/config.json
agents install   # background service: launchd (macOS) or systemd --user (Linux)
```

For multi-account pairing instead of sharing the owner key, run `agents login` on the device and approve the 8-character code in **Access & Devices**. To run directly from a checkout: `pnpm --filter @alixex/agents-cli start`.

**3. Open the Web console or build native apps**

Open your relay URL in any browser and enter `AGENTS_KEY` (or a `phk_…` sub-account key) once. To package native desktop or mobile clients with [`nsh`](https://github.com/longbridge/nsh):

```bash
pnpm nsh:package:web      # static web bundle
pnpm nsh:package:macos    # macOS .app
pnpm nsh:package:windows  # Windows bundle
pnpm nsh:package:linux    # Linux AppImage
pnpm nsh:package:ios      # iOS app
pnpm nsh:package:android  # Android APK
```

Pushing a `v*` tag triggers [`.github/workflows/release-clients.yml`](./.github/workflows/release-clients.yml) to build all 6 targets and attach them to a GitHub Release.

More detail in [`apps/cli/README.md`](./apps/cli/README.md), [`apps/relay-cf/README.md`](./apps/relay-cf/README.md), and [`apps/client-nsh/README.md`](./apps/client-nsh/README.md).

## Fleet (optional)

The control plane works standalone without Fleet. Fleet adds an optional team brain on the **device**: memory, policies, routines, medic self-repair, and graduated autonomy.

```bash
agents fleet-init   # seeds ~/.config/agents/fleet/ from templates/fleet (idempotent)
agents status       # shows current autonomy level
```

| Autonomy level         | What changes                                                               |
| ---------------------- | -------------------------------------------------------------------------- |
| `onboarding` (default) | Self-generated work waits for you; hub housekeeping routines may still run |
| `assisted`             | Business choice cards may follow the recommendation without waking you     |
| `autonomous`           | Same, plus self-generated routines dispatch without a batch approval       |

Set `"dispatch": { "harness": "claude" }` (or `cursor`, `codex`, …) in `~/.config/agents/fleet/config.json` before routines start sessions — no silent default harness.

**What never goes fully automatic:**

- **Approvable hard gates** (`merge`, `force-push`, `publish`…) still require a decision card and unlock only for **that session**.
- **Always-blocked commands** (`gh repo delete`, `gh secret`, `rm -rf /|~`, `gates.extra`) can never be unlocked by a card.
- **Ordinary tool asks** still follow `~/.claude/settings.json`; raising autonomy never sets `bypassPermissions`.

Architecture notes: [`notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md`](./notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md).

## What this costs

**Zero to the author, and well inside Cloudflare's Free plan for self-hosters.** Everyone deploys their own Worker to their own Cloudflare account and runs the CLI on their own machines — no third-party server sits in the middle.

| Resource                | Free plan per day         | Typical day of real use                         |
| ----------------------- | ------------------------- | ----------------------------------------------- |
| Worker requests         | 100,000                   | a few hundred (page loads + WebSocket upgrades) |
| Durable Object requests | 100,000                   | one per session event                           |
| Durable Object compute  | 13,000 GB-s               | Hibernation sleeps between messages             |
| DO SQLite storage       | 5 GB, 100k row writes/day | history capped at 1,500 events per session      |

Static assets are free and unlimited; `run_worker_first` excludes static JS, CSS, and icons so they never count as Worker invocations.

### Flood protection

On the free plan, exceeding 100k daily requests returns Cloudflare Error 1027 (an outage, not a bill). To block single-source brute-force floods **before** they reach your Worker, bind a custom domain (turn off `workers_dev`) and install a Cloudflare WAF rate-limiting rule:

```bash
cd apps/relay-cf
CLOUDFLARE_API_TOKEN=... bin/protect.sh    # Zone / Rate Limiting Rules / Edit
```

Inside the Worker, wrong login attempts cost a single IP-sharded `Limiter` Durable Object round trip and return `429` once the threshold is crossed.

## The CLI is scriptable

```bash
agents help              # commands, configuration, environment variables, exit codes
agents status --json     # machine-readable snapshot (never prints keys or tokens)
agents doctor --json     # environment & connectivity diagnostics
agents fleet-init        # seed ~/.config/agents/fleet from templates
agents login             # pair a device via RFC 8628 code (multi-account)
agents install           # background service (starts at login, restarts on crash)
```

Exit codes: `0` success · `1` runtime failure · `2` bad usage or missing configuration. Set `AGENTS_URL` and `AGENTS_KEY` (or `AGENTS_TOKEN`) for non-interactive runs.

## Layout

| Part              | Directory           | Notes                                                                                                          |
| ----------------- | ------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Relay**         | `apps/relay-cf`     | Cloudflare Worker + Durable Objects (`Hub`, `Directory`, `Limiter`): WS routing, tenant sharding, preview      |
| **Web Console**   | `apps/relay-cf/web` | `/` static zero-JS landing page and `/app` web console (ranui + Vite)                                          |
| **6-Platform UI** | `apps/client-nsh`   | `longbridge/nsh` client for Web, macOS, Windows, Linux, iOS, and Android                                       |
| **Device CLI**    | `apps/cli`          | Outbound WSS, `HarnessRegistry` (Claude SDK / `cursor-agent` / ACP), spill, preview — npm `@alixex/agents-cli` |
| **Protocol**      | `packages/protocol` | Shared wire types, single source of truth — npm `@alixex/agents-protocol`                                      |
| **Fleet**         | `packages/fleet`    | Autonomy helpers, choice cards, hard gates, routines, judge — npm `@alixex/agents-fleet`                       |
| **Templates**     | `templates/fleet`   | Seed files for `agents fleet-init` → `~/.config/agents/fleet/`                                                 |

Contributing, conventions, and engineering invariants: [AGENTS.md](./AGENTS.md).

## Security

- **Signed sessions, never raw keys on business routes**: `AGENTS_KEY` (constant-time compared) or a built-in sub-account key (`phk_…`, SHA-256 hashed) is exchanged once at `POST /api/login` for an HMAC-signed `v1.session` (Web uses `HttpOnly` cookies; native clients use `Authorization: Bearer`). Raw keys are rejected on business routes, and auth headers are stripped before forwarding to DOs or `/p/` preview tunnels.
- **Structural multi-account isolation**: Every sub-account (`acct:<uuid>`) or optional external SSO account (`gh:<id>`) routes to its own **Durable Object shard** (`u:<userId>`). Device queries (`log.read`, `fs.read`, `usage.stats`) reply strictly point-to-point to the asking client and enforce `realpathSync` root confinement.
- **Revocable credentials**: Paired devices (`agt_…`) and built-in sub-account keys (`phk_…`) can be revoked individually; deleting a sub-account immediately invalidates its key, paired devices, and existing sessions, and wipes its Hub DO.
- **Outbound only**: Devices never open an inbound port or require a public IP. Local secrets (`.dev.vars`, `*.local.*`, `wrangler.local.jsonc`) are gitignored.
- **Local = remote permissions**: No `permissionMode`, `allowedTools`, empty `settingSources`, or `--yolo` flags are ever passed. Threat model: [SECURITY.md](./SECURITY.md).

## Indexing this deployment

`/` ships with `noindex` by default so forks stay private. To opt into search indexing, set:

```jsonc
"vars": { "PUBLIC_SITE_URL": "https://pharos.example.com" }
```

That enables `robots.txt`, `/sitemap.xml`, and canonical links on `/`. The console at `/app` is `noindex` on every deployment, always.

## Decision log

Key architectural decisions, postmortems, and rejected designs live in [`notes/`](./notes/README.md).

## License

[MIT](./LICENSE)
