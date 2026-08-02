# agents

[简体中文](./README.zh-CN.md)

**See, steer and approve the coding agents running on your own machines — from your phone.**

One web page (installable as a PWA) shows every session on every machine you own. Tap into a
session to answer the agent, approve or reject the commands it wants to run, dispatch a new
task, or proxy a machine's dev server into your browser.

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

|                           |                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Status board**          | Every machine × every session at a glance: running, waiting for approval, done, failed                |
| **Dispatch from a phone** | Pick a machine, pick a project directory, describe the task (typing or dictation)                     |
| **Remote approval**       | When the agent wants to run a command or edit a file, a card appears on your phone — allow or deny    |
| **Dev-server preview**    | Proxy `localhost:5173` on the device into your phone browser                                          |
| **Session history**       | Events are stored in the relay and replayable; sessions resume with their context after a CLI restart |
| **Logs & export**         | Browse the agent's own transcripts on the device and download any session as Markdown or raw JSONL    |
| **Token usage**           | Tokens per day and per model across **every** session on that machine, including ones you ran locally |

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

**Check on what is running.** Open the page on your phone. Every machine is a card, every
session a row, each with a coloured dot: running, waiting for you, done, failed. A session
waiting for approval says so on the card, so you can tell at a glance whether anything needs
you.

**Send a task to a machine.** Tap **New task**, pick the machine and the project directory,
describe what you want, send. That is the same as walking to that machine and typing it into
`claude`. Tap the microphone to dictate instead of typing — tap again to stop — in whichever
language the interface is set to.

**Answer the agent.** Tap into a session to read what it is doing and reply, exactly as you
would in a terminal. `/` in the message box completes slash commands (`/model`, `/usage`,
`/context`, `/compact`…), so `/usage` on the phone tells you where your quota stands.

**Approve a command.** When the agent wants to run something your settings say to ask about, a
card appears with the exact command. Allow or deny. Nothing runs while you decide; an approval
nobody answers for 30 minutes is treated as a denial.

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

**1. Deploy the relay** (once, about two minutes)

```bash
pnpm install
cd apps/relay-cf
npx wrangler login
pnpm deploy                          # → https://agents.<your-subdomain>.workers.dev
npx wrangler secret put AGENTS_KEY   # access key; openssl rand -hex 16 is a good one
```

To use your own domain, copy `wrangler.jsonc` to `wrangler.local.jsonc` (gitignored) and add:

```jsonc
"routes": [{ "pattern": "agents.example.com", "custom_domain": true }],
```

then `pnpm deploy` again — Cloudflare handles DNS and certificates.

**2. Connect each machine**

```bash
npm i -g @alixex/agents-cli
agents   # asks for the relay URL and key once, saves ~/.config/agents/config.json
```

To keep it running across reboots and crashes (your machine has to stay online while you are
out):

```bash
agents install   # launchd service (macOS)
```

Install globally rather than through `npx` before doing that — the service points at wherever
the CLI was launched from, and npm may prune its `npx` cache. From a checkout of this repo
instead: `pnpm --filter @alixex/agents-cli start`.

**3. Open the relay URL on your phone** and enter the key once. On iOS use Share → Add to Home
Screen; on Android, Chrome's "Install app".

More detail in [`apps/cli/README.md`](./apps/cli/README.md) and
[`apps/relay-cf/README.md`](./apps/relay-cf/README.md).

## What this costs

**Nothing to the author, however many people use it, and that is structural rather than
generous.** There is no service here to run. Everyone deploys their own relay to their own
Cloudflare account and runs the CLI on their own machines; a fork's traffic is billed to the
fork. Nobody's usage lands on anybody else's bill, and no data passes through a third party.

For **your own** deployment, it is a single-user tool and the free plan is sized for many
multiples of that:

| Resource                | Free plan per day         | What a day of real use looks like               |
| ----------------------- | ------------------------- | ----------------------------------------------- |
| Worker requests         | 100,000                   | a few hundred (each page load, plus WebSockets) |
| Durable Object requests | 100,000                   | one per session event                           |
| Durable Object compute  | 13,000 GB-s               | the object sleeps between messages              |
| DO SQLite storage       | 5 GB, 100k row writes/day | history is capped at 1500 events per session    |

Static assets are free and unlimited, and this repo's `run_worker_first` is scoped so the
console's own JS, CSS and icons stay on that free path rather than becoming billed Worker
invocations.

Two things worth knowing if you publish your URL:

- **Only `/` is public.** Everything else — the console, the WebSocket, the preview tunnel —
  returns 401 without the key. A stranger who finds your deployment gets a landing page and
  nothing more, and failed logins are rate-limited.
- **Your landing page is the one billable public surface.** One visit is one Worker request.
  If a link ever gets popular, that is the number that moves. Deployments are private by
  default (`noindex`, and `PUBLIC_SITE_URL` unset), so this only applies if you deliberately
  opt into being indexed.

Where money genuinely gets spent is your Claude subscription or API usage — the agent runs on
your machine, against your account, exactly as if you had typed the prompt there. The **Tokens**
screen exists to make that number visible from the phone.

## The CLI is scriptable

```bash
agents help              # commands, configuration, environment variables, exit codes
agents status --json     # machine-readable: relay URL, config source, service state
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

Contributing, conventions and the traps worth knowing: [AGENTS.md](./AGENTS.md).

<details>
<summary>The repository also holds a previous generation (Rust relay + ttyd terminal)</summary>

`apps/relay-rs` (Rust relay with OIDC multi-tenancy), `apps/agent` (ttyd bridge) and
`apps/web` (xterm terminal) predate the move to Cloudflare. They are kept as a record and are
not evolved. The reasoning behind the move is in
[changelog/2026-08-02-pivot-to-cloudflare](./changelog/2026-08-02-pivot-to-cloudflare.md).

</details>

## Security

- Access is a single shared key, `AGENTS_KEY` (a single-user product — no OIDC, on purpose):
  the browser exchanges it for an HttpOnly cookie, the CLI sends it in an `x-agents-key`
  header, and comparisons are constant-time.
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

Key decisions and dead ends live in [`changelog/`](./changelog) — including the two designs
that real use rejected, and the constraint that runs through all of it: **the install steps
are part of the product.**

## License

[MIT](./LICENSE)
