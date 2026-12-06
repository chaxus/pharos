# Pharos

[简体中文](./README.zh-CN.md) · *formerly `agents`*

**A quiet lighthouse over the coding agents running on your own machines — watch, steer, and approve from your phone.**

One web page (installable as a PWA) shows every session on every machine you own. Tap into a
session to answer the agent, approve or reject the commands it wants to run, answer a
**decision card** when something irreversible is at stake, dispatch a new task, or proxy a
machine's dev server into your browser.

The long-term product direction is a hybrid: keep this realtime control plane (and
remote = local permissions), and grow an autonomous team brain on top — see
[`notes/proposed/architecture/2026-11-09-autonomous-team-from-noop.md`](./notes/proposed/architecture/2026-11-09-autonomous-team-from-noop.md).

```
   phone / any browser  ──►  https://<your domain or workers.dev>
                              │  relay = Cloudflare Worker + Durable Object
                              │  (hosts the console, routes WebSockets, keeps history)
                              ▼
   each Mac / Linux box  ──►  one command starts the CLI (outbound only —
                              no public IP, no open port, no tunnel)
                              └─ embeds the Claude Agent SDK to host sessions
```

**One CLI per machine is the whole install.** No ttyd, no tmux, no Tailscale, no VPN. That
constraint is not an accident — two earlier designs were rejected in real use because setup
was the part that made them not worth opening.

## What it does

|                           |                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| **Status board**          | Every machine × every session at a glance: running, needs you, done, failed                               |
| **Dispatch from a phone** | Pick a machine, pick a project directory, give a one-sentence **goal** (or a plain task)                  |
| **Remote approval**       | When the agent wants to run a command or edit a file, a card appears on your phone — allow or deny        |
| **Decision cards**        | Irreversible steps (merge, force-push, publish, …) ask with options + a recommendation, not a bare yes/no |
| **Fleet (optional)**      | Seed a team workbench on the device; routines tick in the background; raise autonomy so it asks less      |
| **Dev-server preview**    | Proxy `localhost:5173` on the device into your phone browser                                              |
| **Session history**       | Events are stored in the relay and replayable; sessions resume with their context after a CLI restart     |
| **Logs & export**         | Browse the agent's own transcripts on the device and download any session as Markdown or raw JSONL        |
| **Token usage**           | Tokens per day and per model across **every** session on that machine, including ones you ran locally     |

English and Simplified Chinese, light and dark following the system.

A session dispatched from your phone is an ordinary local session. The CLI runs the Claude
Agent SDK on your machine with the same system prompt as the `claude` CLI, your `CLAUDE.md`,
your `~/.claude/settings.json`, your permission rules, your MCP servers and your slash
commands — and it writes to the same `~/.claude/projects` transcripts the CLI and the VS Code
extension write. Nothing is tightened or loosened for being remote: where a local run would
prompt you in the terminal, a remote one puts the same prompt on your phone.

## Using it

Once it is set up, this is the whole thing — there is nothing to launch and nothing to keep
open. Your machine sits connected; you open a web page.

**Check on what is running.** Open the page on your phone. Anything parked on you — tool
approvals or decision cards — is collected at the top in a **Needs you** inbox; answer right
there (recommended options are highlighted), or tap the row to open the full session. Below
that, every machine is a card, every session a row, each with a coloured dot: running, needs
you, done, failed.

**Send a goal to a machine.** Tap **New goal**, **pick an agent first** (Claude Code, Codex, … —
there is no default; dispatch refuses without a choice), then the project directory, then one
sentence (typing or dictation). Leave **Fleet goal** checked so the device wraps it as
dispatcher instructions. Uncheck it for a plain prompt on that harness. Extra ACP agents
(Codex / OpenCode / Pi / Goose, magpie-style) are merged from
[`templates/harnesses.example.json`](./templates/harnesses.example.json) into
`~/.config/agents/config.json`.

**Answer the agent.** Tap into a session to read what it is doing and reply, exactly as you
would in a terminal. `/` in the message box completes slash commands (`/model`, `/usage`,
`/context`, `/compact`…), so `/usage` on the phone tells you where your quota stands.

**Approve a command (批命令).** When the agent wants to run something your **local** Claude
settings say to ask about, a card appears with the exact command. Allow or deny. Nothing runs
while you decide; 30 minutes with no answer is a denial. Want fewer of these? Change
`~/.claude/settings.json` on that machine — agents does not invent a second permission layer.

**Answer a decision (点决策).** For irreversible Bash (merge, force-push, publish, …) the card
is options + a recommendation — pick one, or skip. Same composer slot as approvals; same
30-minute timeout. Repo delete / secrets / `rm -rf /|~` stay hard-blocked even after you unlock
other gates for the session.

**Look at the result.** Tool output is collapsed under each call — tap to expand. To keep a
session, open **Logs** on the machine's card and export it as Markdown (for reading) or raw
JSONL (for archiving or feeding back into tooling). Those come from the machine's own
transcripts, so an export is complete even where the board's history was trimmed.

**See what it costs.** The same screen's **Tokens** tab reports input, output and cache tokens
per day and per model, for **every** session on that machine — including the ones you ran
yourself in a terminal. Export as CSV if you want it in a spreadsheet.

**Look at a page it built.** **Preview** proxies a dev server running on that machine
(`localhost:5173` and friends) into your phone browser. No HMR — refresh by hand.

## Setting it up

You need: Node ≥ 23, pnpm, a Cloudflare account (free plan is fine — see
[Cost](#what-this-costs)), and [Claude Code](https://claude.com/claude-code) installed and
signed in on each machine.

**Recommended: one-shot install** (Noop-style primary bootstrap)

```bash
git clone https://github.com/chaxus/agents.git && cd agents
./install.sh
# Or reuse a relay: AGENTS_URL=https://agents.<subdomain>.workers.dev AGENTS_KEY=… ./install.sh
```

Deploys or reuses the Worker, writes `~/.config/agents/config.json` and a durable
`vapid.json` (Push keys → Worker secrets), runs `fleet-init`, links `agents` onto
`~/.local/bin`, and installs a background service (launchd on macOS, systemd --user on
Linux). Open the relay URL on your phone and paste the key once; enable Push in Settings.

**Manual steps** (if you prefer to drive each piece):

**1. Deploy the relay** (once, about two minutes)

```bash
pnpm install
cd apps/relay-cf
npx wrangler login
pnpm run deploy                          # → https://agents.<your-subdomain>.workers.dev
npx wrangler secret put AGENTS_KEY   # access key; openssl rand -hex 16 is a good one
```

To use your own domain, copy `wrangler.jsonc` to `wrangler.local.jsonc` (gitignored) and add:

```jsonc
"routes": [{ "pattern": "agents.example.com", "custom_domain": true }],
```

then `pnpm run deploy` again — Cloudflare handles DNS and certificates.

**CI auto-deploy (optional).** Push to `main` can ship the same workers.dev Worker without a
laptop: add Actions secret `CLOUDFLARE_API_TOKEN` (Workers edit). Optional secrets
`CLOUDFLARE_ACCOUNT_ID` and `AGENTS_KEY`, plus repository variable `AGENTS_READBACK_URL`.
Without the token the Deploy workflow skips green. Custom domains via
`wrangler.local.jsonc` are still local-only — that file is gitignored. See
[`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml).

**2. Connect each machine**

```bash
npm i -g @alixex/agents-cli
agents   # asks for the relay URL and key once, saves ~/.config/agents/config.json
```

To keep it running across reboots and crashes (your machine has to stay online while you are
out):

```bash
agents install   # launchd (macOS) or systemd --user (Linux)
```

Install globally rather than through `npx` before doing that — the service points at wherever
the CLI was launched from, and npm may prune its `npx` cache. From a checkout of this repo
instead: `pnpm --filter @alixex/agents-cli start`.

**2b. (Optional) Seed the fleet workbench** on that machine — once, when you want routines and
graduated autonomy rather than only phone-dispatched sessions:

```bash
agents fleet-init   # copies templates/fleet → ~/.config/agents/fleet/ (idempotent)
agents status       # shows autonomy level once seeded
```

Then keep `agents` / `agents install` running as usual. The tick starts only when the home is
seeded. Raise the level later in `~/.config/agents/fleet/config.json` (`onboarding` →
`assisted` → `autonomous`). Details in [Fleet](#fleet-optional).

**3. Open the relay URL on your phone** and enter the key once. On iOS use Share → Add to Home
Screen; on Android, Chrome's "Install app".

More detail in [`apps/cli/README.md`](./apps/cli/README.md) and
[`apps/relay-cf/README.md`](./apps/relay-cf/README.md).

## Fleet (optional)

The control plane above works without fleet. Fleet is the team brain on the **device**: policies,
memory, routines, and when a choice card may answer itself.

```bash
agents fleet-init
# edit ~/.config/agents/fleet/config.json if you want, then:
agents                 # or agents install — tick runs beside the relay connection
```

| Autonomy level         | What changes                                                                      |
| ---------------------- | --------------------------------------------------------------------------------- |
| `onboarding` (default) | Self-generated work mostly waits for you; hub housekeeping routines may still run |
| `assisted`             | Business choice cards may follow the recommendation without waking you            |
| `autonomous`           | Same, plus self-generated routines dispatch without a batch approval              |

Set `"dispatch": { "harness": "claude" }` (or `codex`, …) in `fleet/config.json` before
routines may start sessions — same rule as the phone: no silent default agent.

**What never goes fully automatic**

- Hard gates: merge / force-push / publish… still need a decision card (APPROVABLE). After you
  tap allow once, those stay unlocked only for **that session**.
- ALWAYS blocked: `gh repo delete`, `gh secret`, `rm -rf /` or `~`, and anything in
  `gates.extra` — a card cannot unlock them.
- Ordinary tool asks still follow `~/.claude/settings.json`. Raising fleet autonomy does **not**
  set `bypassPermissions`.

Policy text the agents read: `~/.config/agents/fleet/policies/autonomy.md` (from
[`templates/fleet`](./templates/fleet)). Architecture:
[`notes/proposed/architecture/2026-11-09-autonomous-team-from-noop.md`](./notes/proposed/architecture/2026-11-09-autonomous-team-from-noop.md).

## What this costs

**Nothing to the author, however many people use it, and that is structural rather than
generous.** There is no service here to run. Everyone deploys their own relay to their own
Cloudflare account and runs the CLI on their own machines; a fork's traffic is billed to the
fork. Nobody's usage lands on anybody else's bill, and no data passes through a third party.

For **your own** deployment, the free plan is sized for many multiples of one account's real
usage — see [`notes/implemented/architecture/2026-08-09-communication-transport.md`](./notes/implemented/architecture/2026-08-09-communication-transport.md)
for how that holds up as the number of accounts on one deployment grows.

| Resource                | Free plan per day         | What a day of real use looks like               |
| ----------------------- | ------------------------- | ----------------------------------------------- |
| Worker requests         | 100,000                   | a few hundred (each page load, plus WebSockets) |
| Durable Object requests | 100,000                   | one per session event                           |
| Durable Object compute  | 13,000 GB-s               | the object sleeps between messages              |
| DO SQLite storage       | 5 GB, 100k row writes/day | history is capped at 1500 events per session    |

Static assets are free and unlimited, and this repo's `run_worker_first` is scoped so the
console's own JS, CSS and icons stay on that free path rather than becoming billed Worker
invocations.

### Nobody else can use your deployment

This section describes the default key-only mode. (With GitHub sign-in on, isolation comes
from routing instead — each account's data lives in its own storage, unreachable by any other
account's session regardless of who finds the URL. Both modes can be on at once.)

Not "shouldn't" — **cannot**. The console, the WebSocket and the preview tunnel all return
`401` without your `AGENTS_KEY`; a stranger who finds the URL gets the landing page and
nothing else. This package ships no relay address, so a CLI has to be pointed at one
deliberately, and pointing it at yours without the key fails the handshake — at which point
the CLI **stops instead of reconnecting**, so a mistake does not turn into steady traffic.

The flip side is that the key _is_ the identity: whoever holds it sees your machines and can
dispatch to them. Generate it with `openssl rand -hex 16` and treat it like an SSH private
key. At 128 bits it is not guessable, so guessing is not the threat — volume is.

### If someone floods it

Two facts decide the answer, and they are worth knowing before designing around it:

- **On the free plan you cannot be charged.** Past 100,000 requests in a day Cloudflare stops
  invoking the Worker and returns [Error 1027](https://developers.cloudflare.com/workers/platform/limits/).
  That is an outage, not an invoice. Overage only becomes money on the paid plan.
- **Blocking in the Worker does not save anything.** By the time your code answers `401`, the
  request has already been billed. Rate limiting inside the app protects the _key_, not the
  _bill_. Only Cloudflare's own layers help there: WAF custom rules and rate limiting rules run
  [before Workers](https://developers.cloudflare.com/waf/feature-interoperability), and requests
  they block are **not counted** as Worker requests.

So if you expect to be a target, put a rate limiting rule in front of it — which needs a
**custom domain** (a `workers.dev` subdomain is not your zone, so WAF rules do not apply to
it, which is also why `wrangler.jsonc` tells you to turn `workers_dev` off once a domain is
bound). There is a script for it:

```bash
cd apps/relay-cf
CLOUDFLARE_API_TOKEN=... bin/protect.sh    # hostname read from wrangler.local.jsonc
```

The token needs exactly one permission — **Zone / Rate Limiting Rules / Edit** — on the zone
holding your hostname; create it under
[API Tokens](https://dash.cloudflare.com/profile/api-tokens) → Create Token → Custom token.
Your `wrangler login` credentials are not enough on purpose: they carry `zone (read)` only.

The rule it installs blocks an IP for 10 seconds after 20 requests to `/api/login` in 10
seconds — the free plan's ceiling (one rule, 10s window, 10s block, Block-only). It refuses to
overwrite rules you already have unless you pass `--force`. Paid plans allow longer windows;
raise them there.

Set expectations honestly: that stops a single-source flood. A distributed one needs Managed
Challenge or Under Attack mode, neither of which this script touches.

Inside the app, the unauthenticated login path is kept as cheap as it can be: one Durable
Object round trip per attempt rather than two. That detail matters more than it sounds — the
rate limiter used to cost two DO requests per wrong guess, which meant it _amplified_ the cost
of the abuse it exists to discourage.

**Your landing page is the one billable public surface.** One visit is one Worker request.
Deployments are private by default (`noindex`, `PUBLIC_SITE_URL` unset), so this only applies
if you deliberately opt into being indexed.

Where money genuinely gets spent is your Claude subscription or API usage — the agent runs on
your machine, against your account, exactly as if you had typed the prompt there. The **Tokens**
screen exists to make that number visible from the phone.

## The CLI is scriptable

```bash
agents help              # commands, configuration, environment variables, exit codes
agents status --json     # machine-readable: relay URL, config source, fleet, service state
agents fleet-init        # seed ~/.config/agents/fleet from templates (idempotent)
agents install           # background service (starts at login, restarts on crash)
```

Exit codes: `0` success · `1` runtime failure · `2` bad usage or missing configuration.
Set `AGENTS_URL` and `AGENTS_KEY` to configure without any prompt — required when stdin is not
a terminal, where the CLI refuses to ask rather than hang.

## Layout

| Part           | Directory           | Notes                                                                                                      |
| -------------- | ------------------- | ---------------------------------------------------------------------------------------------------------- |
| **Relay**      | `apps/relay-cf`     | Worker + Durable Object: console hosting, WebSocket routing, history (DO SQLite), preview tunnel           |
| **Web**        | `apps/relay-cf/web` | `/` landing page (static, no JS) and `/app` console (ranui + builder, Vite)                                |
| **Device CLI** | `apps/cli`          | Outbound connection, Agent SDK sessions, permission forwarding, preview tunnel — npm: `@alixex/agents-cli` |
| **Protocol**   | `packages/protocol` | Wire types shared by all three, single source of truth — npm: `@alixex/agents-protocol`                    |
| **Fleet**      | `packages/fleet`    | Autonomy helpers, choice-card parsing, irreversible Bash gates — npm: `@alixex/agents-fleet`               |
| **Templates**  | `templates/fleet`   | Seed for `agents fleet-init` → `~/.config/agents/fleet/` (agents / memory / policies)                      |

Contributing, conventions and the traps worth knowing: [AGENTS.md](./AGENTS.md).

## Security

- Access is a single shared key, `AGENTS_KEY`, by default: the browser exchanges it for an
  HttpOnly cookie, the CLI sends it in an `x-agents-key` header, and comparisons are
  constant-time. This is what keeps a fork deployable with one command — no identity
  provider to register, no account system to run.
- Optionally, sign in with GitHub through a shared identity service instead. Each account
  gets its own devices and history, routed to its own storage rather than filtered out of a
  shared one — isolation is structural, not a permission check that could be missed. Off by
  default, and the shared key keeps working when it's on, so a fork never has to choose.
  **In progress** — design in [`notes/implemented/feature/2026-08-09-github-login-cli-pairing.md`](./notes/implemented/feature/2026-08-09-github-login-cli-pairing.md).
- Devices only ever connect **outbound**: no inbound port, no public IP, no tunnel.
- Key hygiene: `.dev.vars`, `*.local.*`, `.agents-key.local` and `wrangler.local.jsonc` are
  gitignored and must never be committed.
- It lets a remote agent run commands and change files on your machine. Permissions come
  entirely from that machine's own claude configuration — agents neither tightens nor loosens
  them, and offers nowhere to configure them a second time. Where a local run would prompt you
  in the terminal, a remote one prompts you on the phone. To change what is allowed, change
  `~/.claude/settings.json`. Threat model: [SECURITY.md](./SECURITY.md).

## Indexing this deployment

The landing page at `/` ships as `noindex`, so a fork you deploy stays private and does not
compete with anyone else's copy of the same text. To publish yours, set a Worker var:

```jsonc
"vars": { "PUBLIC_SITE_URL": "https://agents.example.com" }
```

That opens up `robots.txt`, publishes `/sitemap.xml`, and adds a canonical link. The console
at `/app` is never indexable.

## Decision log

Key decisions and dead ends live in [`notes/`](./notes) — including the two designs
that real use rejected, and the constraint that runs through all of it: **the install steps
are part of the product.**

## License

[MIT](./LICENSE)
