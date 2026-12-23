# AGENTS.md

Working agreement for coding agents (and humans) in this repository. Everything here is
actionable: commands that work, rules that are enforced, and the traps that have actually
bitten this codebase. Each rule is one to three lines and links to the decision that owns it —
the _why_ lives in [`notes/`](./notes/README.md), never restated here.

`CLAUDE.md` is a symlink to this file. Edit this one.

## What this project is

A self-hosted console for driving coding agents that run on your own machines — and, in
progress, an autonomous team layer on top of that control plane. Parts:

| Part           | Directory           | What it does                                                                                                                          |
| -------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Relay          | `apps/relay-cf`     | Cloudflare Worker + Durable Objects: hosts the site and console, routes WebSocket traffic, stores session history, passkeys & leases  |
| 6-Platform App | `apps/client-nsh`   | Primary console (`longbridge/nsh`) for Web, macOS, Windows, Linux, iOS, Android; staged into `relay-cf/public/app/` on deploy         |
| Landing / Web  | `apps/relay-cf/web` | Zero-JS static landing page (`index.html`), PWA assets, and legacy `ranui` fallback built by Vite                                     |
| Device CLI     | `apps/cli`          | Runs on each machine (`pharos`): dials out to the relay, hosts sessions via Claude Agent SDK / Cursor / ACP, fleet daemon & scheduler |
| macOS Host     | `apps/host-mac`     | Experimental Rust host spike (ACP bridge + WebRTC DataChannel remote screen); not on the main release path                            |
| Protocol       | `packages/protocol` | Wire types & optional E2E helpers shared by relay, CLI and clients. **Single source of truth** — change it here first                 |
| Fleet          | `packages/fleet`    | Autonomy, choice-card helpers, hard gates — product brain primitives (no DOM, no wrangler); npm: `@alixex/agents-fleet`               |
| Templates      | `templates/fleet`   | Seed agents / memory / policies for the local fleet data directory                                                                    |

Why this shape and not ttyd / tmux / Tailscale: [the pivot note](./notes/implemented/architecture/2026-08-02-pivot-to-cloudflare.md).
The hybrid with noop's autonomous team (agents keeps the realtime control plane and
remote=local permissions; fleet brain comes from noop): [the architecture note](./notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md).
The device installs **one** command, and that constraint is the product.

Inside the relay, `src/hub.ts` only routes and fans out WebSocket traffic; every SQL statement
and capacity policy lives in `src/storage.ts`, and every binding and var a deployment
configures lives in `src/env.ts`. On the device, `acp.ts` owns the harness subprocess and the
turn while `acp-translate.ts` reads the protocol's own shapes off the wire — that is where a
protocol version bump lands. In the console, `store.ts` owns state, actions and the relay
connection, `views/*` are pure per-screen functions over the store, and `lib/*` has no DOM
dependency.

## Commands

```bash
pnpm install                     # Node >= 22 at the root, >= 23 for the CLI
pnpm check                       # everything CI runs: typecheck, lint, format, gates, tests
pnpm typecheck                   # every package
pnpm lint                        # oxlint (CI runs it with --deny-warnings)
pnpm format                      # prettier --write (CI checks it; see the gates)
pnpm test                        # relay (real workerd) + CLI + fleet

pnpm --filter @agents/relay-cf dev      # relay on localhost (key in .dev.vars)
pnpm --filter @agents/relay-cf dev:web  # console with hot reload
pnpm --filter @agents/relay-cf run deploy   # vite build + wrangler deploy
pnpm --filter @alixex/pharos start   # device CLI, this machine
pnpm readback https://your-deployment    # ask a live deployment whether it still behaves
```

`pnpm test` for the relay runs `vite build` first: some tests read the built HTML through the
assets binding, so a stale `public/` would test the wrong thing.

### The gates

Each one exists because the rule above it was broken once and nobody noticed:

| Gate                                  | Enforces                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------- |
| `node scripts/verify-notes.mjs`       | `notes/` lifecycle folders, `Status:` agreeing with the folder, alternatives recorded |
| `node scripts/verify-md-links.mjs`    | every relative markdown link resolves                                                 |
| `node scripts/verify-doc-pairing.mjs` | `README.md` / `README.zh-CN.md` pairs stay structurally identical and confirmed       |
| `node scripts/verify-file-size.mjs`   | the ~500-line rule below                                                              |
| `pnpm format:check`                   | prettier, which was write-only until 33 files had drifted                             |

After editing either side of a bilingual pair, bring the other along and re-record:
`node scripts/verify-doc-pairing.mjs --write`.

### Deploy from CI

[`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) ships the relay on every
push to `main` (and on `workflow_dispatch`). It needs the Actions secret
`CLOUDFLARE_API_TOKEN`; without it the job skips green — forks stay quiet. Optional:
`CLOUDFLARE_ACCOUNT_ID`, `AGENTS_KEY` (synced to the Worker after deploy), and the
repository variable `AGENTS_READBACK_URL` (runs readback at the end). CI deploys the
committed `wrangler.jsonc` only; `wrangler.local.jsonc` / custom domains stay a local
`pnpm --filter @agents/relay-cf run deploy`. Details:
[notes/implemented/process/2026-11-11-ci-deploy-relay.md](./notes/implemented/process/2026-11-11-ci-deploy-relay.md).

### The readback

Gates run before a change lands; [`scripts/readback.mjs`](./scripts/readback.mjs) asks a
deployment that is already running. It checks only what a deployment does for a stranger —
that the console is still `noindex`, that `/api/*` and the socket still refuse an
unauthenticated caller, that a wrong key is still rejected — so it needs no credentials and
cannot rot when one rotates. CI runs it daily (and after each auto-deploy) once the
repository variable `AGENTS_READBACK_URL` is set; without it the job skips, so a fork never
fails on someone else's site. Run it yourself after a deploy, and again the next day: the
failure this exists for is the one that shows up hours later with nobody watching.

### What is blocking, and what is only this change's problem

A rule introduced into code that already breaks it has to say which of the two it is, or it
becomes either unenforceable or a demand for unrelated cleanup.

- **Blocking, always**: a type error, a failing test, a permission path that widens without
  a test, a secret in the repository, a bilingual pair left out of sync, a note whose
  `Status:` disagrees with its folder.
- **This change's files only**: naming, file placement, the note requirement, and the
  documentation that accompanies altered behaviour. They apply to what this change creates
  or meaningfully rewrites, not to everything it happens to touch.
- **Ratcheted**: the file-length limit. Existing offenders owe no cleanup during ordinary
  work, but no change may make one worse, and a file that shrinks re-records at the tighter
  mark. `node scripts/verify-file-size.mjs --write` after a split.
- **Not licence to widen scope**: none of the above asks for a cleanup task, phase or
  acceptance criterion that the change did not already need. Finding an old violation is a
  reason to leave it alone unless it is in the way.

## Conventions that are enforced

- **TypeScript strict, ESM.** Node-side relative imports carry the `.ts` extension (NodeNext).
- **English everywhere in code**: comments, `console` output, user-facing strings. Chinese
  exists only as one locale inside `web/lib/i18n.ts`, where **English is the base dictionary**.
  Notes under `notes/` are Chinese; that is the one exception.
- **Check `ranuts` before writing a utility.** Already in use: `debounce`, `deferred`,
  `withTimeout`, `withTimeoutFallback`, `crc32`. It works inside workerd.
- **~500 lines per file** (tests exempt), enforced by `verify-file-size` as a ratchet: a
  file already over the line is recorded at its current length and may shrink but never
  grow. Split by responsibility rather than recording a new one.
- **Design tokens only.** Every colour, space, radius, shadow and duration in the console and
  the landing page comes from ranui custom properties (`--ran-*`). The single local scale —
  type sizes and z-index layers — is defined in `web/styles/base.css`; nothing else may
  invent values. Blue is reserved for links and focus; `--ran-color-primary` is the one accent.
  Styles split per screen under `web/styles/`, `style.css` only aggregates imports, and
  `styles/landing.css` imports the token layer itself because the landing page loads no JS.
- **Reactive copy**: write `.text(() => t('key'))`, never `.text(t('key'))` — the second form
  does not update when the language changes.
- **Never `document.getElementById`** for elements you created: use builder's `createRef()` +
  `.ref(holder)`. Only the mount point uses `getElementById`, once.
- **Layers toggle with `display`**, not `Show`: elements wired imperatively after mount
  (dictation, textarea auto-grow) must not be unmounted.
- **Every non-trivial change carries a note** in the same commit — new behaviour, a changed
  contract, a wire or on-disk format, tooling, testing strategy. Format and placement:
  [notes/README.md](./notes/README.md).

## Remote equals local

A task dispatched from a phone is an ordinary local session on that machine. **The machine's
own claude configuration is the only source of truth**; this repo does not offer a second place
to configure permissions.

`session.ts` passes `cwd`, `resume`, `systemPrompt`, `canUseTool` — and a unit test pins that
set when no fleet brain is loaded. When the fleet home is seeded and `brain.mcp` is not false,
it may also pass `mcpServers` for the local fleet list/read/write tools (never a second
permission plane). Three options must never be passed, each for a measured reason recorded in
[the first-day postmortem](./notes/postmortem/2026-08-02-first-day-in-production.md):
`settingSources` (passing `[]` silently disables CLAUDE.md, MCP, hooks and skills),
`permissionMode`, and `allowedTools` (it is not a restriction — it bypasses `canUseTool` and
overrides the user's own deny rules). `systemPrompt` is the one that must be passed explicitly.

Before adding any option, apply the discriminator from
[the provider note](./notes/implemented/feature/2026-08-03-multi-agent-and-providers.md):
**can the machine change it for a single invocation by itself?** If yes (`env`, `model`), it can
be a dispatch parameter. If it can only be changed in a global config file, it is configuration
and agents must not touch it. `env`/`model` are not a precedent for anything else.

The one policy this repo owns: an approval nobody answers within 30 minutes is treated as a
denial, because the alternative is a session parked forever. It only ever tightens. The same
timeout applies to **choice cards** (fleet / irreversible-gate questions with options).

**Choice cards vs tool approvals.** `kind: 'decision'` on the wire already means a permission
was answered; business questions use `choice` / `choiceAnswer` and `choice.answer` /
`choice.ignore`. Irreversible Bash (merge, force-push, publish, …) is detected with
`@alixex/agents-fleet`'s `isGatedBash` inside `canUseTool` and upgraded to a choice card —
still never via `permissionMode` / `allowedTools`.

Provider profiles (`apps/cli/src/profiles.ts`) are optional and live entirely on the device:
base URL, key and model stay in `~/.config/agents/config.json`. **The wire carries only the
profile name**, the relay stores only the name, the console shows only a label. An unknown
name is an error, never a fall back to the machine default — silently switching provider means
you think you are on the cheap one while burning the subscription, and that mistake surfaces on
the bill.

## Other harnesses (ACP)

The device drives any harness that speaks the [Agent Client Protocol](https://agentclientprotocol.com)
over stdio, as a subprocess. Nothing in the code names a particular one: the device owns the
launch command, in `~/.config/agents/config.json`, so credentials stay on the machine and a
harness that changes its boot sequence is a config edit rather than a release.

```jsonc
"harnesses": {
  "dsh": {
    "label": "DeepSeek Harness",
    "command": "npx",
    "args": ["-y", "@deepseek-ai/dsh", "--profile", "/path/to/acp.cordis.yml"],
    "env": { "DEEPSEEK_API_KEY": "…" },
    // Conservative on purpose — raise a flag only once you have seen that harness send it.
    "capabilities": { "toolActivity": false, "thinking": false, "plan": false, "usage": false }
  }
}
```

**Declared capabilities are a promise to the browser.** Claiming one the harness does not
honour produces an empty panel, which a reader interprets as a stuck agent; the default is
approvals only. Approvals are a real request/response pair, so the one thing this project adds
still works. **This device creates sessions and never reloads one**, so a revived session
starts a fresh context and **says so** rather than implying continuity — that is our choice,
not the protocol's limit: v1 carries `session/load` behind the agent's own `loadSession`
capability. It did not when this was written against SDK 0.25, and the comment claiming so
outlived the fact, which is why nothing here quotes a protocol version any more. Every ACP
session owns a subprocess, reaped after 30 idle minutes; the next message reconnects and
announces the fresh context.

DeepSeek as a _model_ needs none of this — that is a provider profile above, and it runs on the
built-in host. The distinction is [the harness/provider split](./notes/implemented/feature/2026-08-03-multi-agent-and-providers.md).

## Logs and tokens

**The authoritative transcript lives on the device, not in the relay.** The Agent SDK writes
`~/.claude/projects/<slug>/<sessionId>.jsonl` — the same untruncated file the claude CLI and
the editor extension use. The copy in the Durable Object is deliberately lossy (per-session
message cap, per-message character cap, a read budget) and exists only for live fan-out and
fast replay. Export and token statistics therefore read from the device; do not harden the
relay's copy instead.

- `dev.req` / `dev.res` is the only channel for the web asking a device a question
  (`log.index`, `log.read`, `usage.stats`). The relay forwards and does not store. Replies go
  **only to the asking client**, never broadcast — transcripts carry paths and spend.
- `log.read` is chunked and base64: UTF-8 characters straddle chunk boundaries, so collect
  every chunk before decoding. Decoding chunk by chunk corrupts text.
- Paths must be validated inside `~/.claude/projects` and end in `.jsonl`. **The browser is not
  a trust boundary**; the shared key is.
- **Count tokens, never money.** A transcript records usage, not prices, and a built-in price
  table expires silently. Spend is reported only for sessions this repo hosted, from the SDK's
  own `modelUsage`, and only when it is real.

## Public surface and indexing

- `/` is a static, zero-JavaScript landing page (`web/index.html`). `/app` is the console
  (`web/app.html`). A signed-in visitor asking for `/` is redirected to `/app`, so old
  bookmarks and installed PWAs keep working.
- **Indexing is opt-in per deployment.** Unless `PUBLIC_SITE_URL` is set in the Worker vars,
  `robots.txt` disallows everything, `/sitemap.xml` 404s and the landing page keeps its
  `noindex` tag. With it set, the Worker swaps that tag for a canonical link pointing at the
  configured URL. The console is `noindex` on every deployment, always.
- If you change any of that, update `apps/relay-cf/test/site.test.ts` — every failure mode
  here is silent in a browser.

## Testing rules (learned the hard way)

- Anything touching **auth, rate limiting, permission resolution or session lifecycle must be
  re-tested**: when these break they break silently (blank page, stuck status, a rate limit
  that never triggers), and production will not tell you.
- Tests must not depend on `.dev.vars` or on the machine's `~/.claude`. CLI tests isolate
  `process.env.HOME`; functions that read files take their paths as arguments (see
  `statusReport`) so a test never touches a real home directory.
- Durable Object storage is **shared inside one test file** — clear the tables in
  `beforeEach` for anything that counts or accumulates.
- Relay tests run in real workerd via `@cloudflare/vitest-pool-workers` (0.20+ is a Vite
  plugin, `cloudflareTest()`; `defineWorkersConfig` no longer exists).

## The CLI is a machine interface

`agents help` documents it; keep that text current when you add a command.

| Command                           | Exit codes                           |
| --------------------------------- | ------------------------------------ |
| `agents [run]`                    | 0 clean shutdown · 1 runtime failure |
| `agents status [--json]`          | 0 configured · 2 not configured      |
| `agents doctor [--json]`          | 0 ready · 2 not configured           |
| `agents fleet-init`               | 0 seeded · 2 templates missing       |
| `agents tick` / `add` / `decide`  | fleet offline · 2 if unseeded        |
| `agents history-grant [--rotate]` | 0 minted (prints token once)         |
| `agents install` / `uninstall`    | 0 done                               |
| anything unrecognised             | 2 (never guessed at)                 |

`status --json` is the machine-readable snapshot: relay URL, where each value came from,
session count, fleet seed/autonomy, service state. **It must never print the access key** — there is a test for it.
When stdin is not a TTY and the config is missing, the CLI exits 2 with an explanation instead
of prompting; under launchd a prompt hangs forever and looks like "connected but idle".

**The published package is JavaScript, not TypeScript.** `prepack` runs `apps/cli/scripts/build.mjs`
(compiling `packages/protocol`, `packages/fleet`, and `apps/cli` with `tsc`, inlining the two
private internal packages into `dist/_vendor/`), and `files` ships only `bin/` + `dist/`, because
**Node refuses to strip types anywhere under `node_modules`** — shipping raw `.ts`, as this
package did until 2026-08-18, installs something that cannot start. `bin/agents.js` loads `src/`
when it exists and `dist/` when it does not, which is exactly "checkout" versus "installed";
`agents install` writes a plist that goes through that same file rather than naming an entry of
its own. Nothing in a checkout exercises any of this, so CI packs `@alixex/pharos`, installs
the single self-contained tarball into an empty project with `npm`, and runs `pharos`. `packages/protocol`
and `packages/fleet` stay `"private": true` workspace packages and are never published separately.

## Safety

- **No secrets in the repo.** `.env`, `*.local.*`, `.dev.vars`, `.agents-key.local` and
  `wrangler.local.jsonc` are gitignored. Personal domains and account details belong in
  `*.local.*` — this is an MIT project other people fork. The same applies to `notes/`, which
  [use placeholders, never real values](./notes/README.md#个人标识): writing the real thing and
  scrubbing it "before going public" was tried once and the reminder sat unread for nine days.
- Auth is a single shared key (`AGENTS_KEY`), constant-time compared, plus the optional
  account layer that routes each account to its own storage.
- The CLI configures **no** permissions of its own — see [Remote equals local](#remote-equals-local).
  Two earlier attempts (an `allowedTools` allowlist, a `permissionMode` override) both turned
  out to silently override the user's configuration and were deleted.
- This software lets a remote agent run commands on someone's computer. Treat changes to the
  permission path with the care you would give an exposed SSH port. See `SECURITY.md`.

## Traps already paid for

- **launchd**: never `npx` in the plist (stdin is `/dev/null`, any prompt hangs forever) — use
  an absolute node path. Pipe logs through `tee`; writing straight to `StandardOutPath` leaves
  the log empty because Node block-buffers to files.
- **Assets**: the Worker runs first, and the assets server answers `/app.html` with a redirect
  to `/app`. Request the extensionless path from `env.ASSETS`, or the redirect comes back
  through the Worker and loops.
- **Slash menu**: it cannot live inside `.slash-bar` — that element's `overflow-x` clips it
  out of sight.
- **Menu clicks**: bind `mousedown`, not `click`; the textarea blurs first and the menu is
  gone before a click lands.
- **A device that says "Connected" while the relay says it is offline**: the socket is
  half-open — open locally, dead upstream, which a proxy in fake-IP mode (Clash and friends,
  `198.18.0.0/15`) produces routinely. `heartbeat.ts` now terminates a socket whose ping goes
  unanswered; the relay's "offline" was always the truthful side.
- **Leftover processes** while developing: `pnpm start` runs `tsx src/index.ts` and the
  installed service runs `bin/agents.js`, so `pkill -f "agents/src/index.ts"` catches the
  first and `pkill -f "bin/agents.js"` the second; the installed service is
  `launchctl bootout gui/$(id -u)/com.chaxus.agents`; its log is `~/Library/Logs/agents.log`.

## Repository visibility & privacy boundary

- **`chaxus/pharos` (formerly `agents`) is Public (MIT)**: keep `apps/relay-cf/wrangler.jsonc` 100% generic (zero personal domains, account/resource IDs, or keys); isolate personal deployment overrides in gitignored `wrangler.local.jsonc` and `.dev.vars`.
- **Ecosystem boundary**: static flagship `chaxus/atlas` is Public; central SSO issuer `chaxus/auth` and dynamic community backend `chaxus/space` stay **Private** so live auth/write/quota surfaces are not exposed white-box.
- **Public-repo hygiene**: never commit secrets, tokens, or local machine absolute paths (`/Users/<name>/...`) in code, docs, or changelogs — use generic placeholders (`/Users/me/...`).
- **Changelogs required (exhaustive / 事无巨细)**: every meaningful change must record a detailed entry in [`changelogs/`](./changelogs/README.md) (format in `changelogs/README.md`: Background, Thinking options table with Chosen/Rejected/Deferred, file-level What we did, Problems and fixes, Verification commands/outcomes, Leftovers) plus an index row. One-line summaries are not done.
- **Never put privacy or security material in changelogs**: no API tokens, OAuth client secrets/private keys, `AGENTS_KEY` values, passwords, personal emails, account/user IDs, private deployment domains, raw cookies, or local machine absolute paths (`/Users/<name>/...`). OK: public URLs, cookie **names**, config paths, secret _slot_ names (`wrangler secret put NAME`). Never paste secret values.
