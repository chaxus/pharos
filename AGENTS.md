# AGENTS.md

Working agreement for coding agents (and humans) in this repository. Everything here is
actionable: commands that work, rules that are enforced, and the traps that have actually
bitten this codebase. `CLAUDE.md` covers the same ground in Chinese, with more background on
why the architecture ended up this way — read it when a decision looks arbitrary.

## What this project is

A self-hosted console for driving coding agents that run on your own machines. Three parts:

| Part       | Directory           | What it does                                                                                                             |
| ---------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Relay      | `apps/relay-cf`     | Cloudflare Worker + one Durable Object: hosts the site and the console, routes WebSocket traffic, stores session history |
| Console    | `apps/relay-cf/web` | The web UI (ranui + builder, Vite), served by the same Worker                                                            |
| Device CLI | `apps/cli`          | Runs on each machine: dials out to the relay, hosts sessions through the Claude Agent SDK                                |
| Protocol   | `packages/protocol` | Wire types shared by all three. **Single source of truth** — change it here first                                        |

`apps/relay-rs`, `apps/agent` and `apps/web` are a previous generation (Rust relay + ttyd
terminal). They are kept, not evolved. Do not add features there.

## Commands

```bash
pnpm install                     # Node >= 22 at the root, >= 23 for the CLI
pnpm typecheck                   # every package
pnpm lint                        # oxlint
pnpm format                      # prettier --write
pnpm test                        # 117 tests: relay (real workerd) + CLI

pnpm --filter @agents/relay-cf dev      # relay on localhost (key in .dev.vars)
pnpm --filter @agents/relay-cf dev:web  # console with hot reload
pnpm --filter @agents/relay-cf run deploy   # vite build + wrangler deploy
pnpm --filter @alixex/agents-cli start   # device CLI, this machine
```

`pnpm test` for the relay runs `vite build` first: some tests read the built HTML through the
assets binding, so a stale `public/` would test the wrong thing.

## Conventions that are enforced

- **TypeScript strict, ESM.** Node-side relative imports carry the `.ts` extension (NodeNext).
- **English everywhere in code**: comments, `console` output, user-facing strings. Chinese
  exists only as one locale inside `web/lib/i18n.ts`, where **English is the base dictionary**.
- **Check `ranuts` before writing a utility.** Already in use: `debounce`, `deferred`,
  `withTimeout`, `withTimeoutFallback`, `crc32`. It works inside workerd.
- **~500 lines per file** (tests exempt). Split by responsibility when a file outgrows it.
- **Design tokens only.** Every colour, space, radius, shadow and duration in the console and
  the landing page comes from ranui custom properties (`--ran-*`). The single local scale —
  type sizes and z-index layers — is defined in `web/styles/base.css`; nothing else may
  invent values. Blue is reserved for links and focus; `--ran-color-primary` is the one accent.
- **Reactive copy**: write `.text(() => t('key'))`, never `.text(t('key'))` — the second form
  does not update when the language changes.
- **Never `document.getElementById`** for elements you created: use builder's `createRef()` +
  `.ref(holder)`. Only the mount point uses `getElementById`, once.
- **Layers toggle with `display`**, not `Show`: elements wired imperatively after mount
  (dictation, textarea auto-grow) must not be unmounted.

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

| Command                        | Exit codes                           |
| ------------------------------ | ------------------------------------ |
| `agents [run]`                 | 0 clean shutdown · 1 runtime failure |
| `agents status [--json]`       | 0 configured · 2 not configured      |
| `agents install` / `uninstall` | 0 done                               |
| anything unrecognised          | 2 (never guessed at)                 |

`status --json` is the machine-readable snapshot: relay URL, where each value came from,
session count, service state. **It must never print the access key** — there is a test for it.
When stdin is not a TTY and the config is missing, the CLI exits 2 with an explanation instead
of prompting; under launchd a prompt hangs forever and looks like "connected but idle".

## Safety

- **No secrets in the repo.** `.env`, `*.local.*`, `.dev.vars`, `.agents-key.local` and
  `wrangler.local.jsonc` are gitignored. Personal domains and account details belong in
  `*.local.*` — this is an MIT project other people fork.
- Auth is a single shared key (`AGENTS_KEY`), constant-time compared. It is the identity;
  there is no multi-user model, deliberately.
- The CLI configures **no** permissions of its own: it names no `permissionMode`, no
  `allowedTools` and no `settingSources`, so the machine's claude configuration is the only
  source of truth. Approvals it cannot skip are routed to the browser instead of a terminal.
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
