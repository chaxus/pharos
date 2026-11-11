# @alixex/agents-cli — the device CLI

[简体中文](./README.zh-CN.md)

The only thing you install on a machine. It dials **out** to your
[agents](https://github.com/chaxus/agents) relay, and when a task arrives it hosts the session
locally through the Claude Agent SDK: messages stream back to the web console, tool calls that
need permission are parked until you approve them from your phone, irreversible Bash is upgraded
to a **decision card** (options + recommendation) via `@alixex/agents-fleet` gates, and the
same connection carries the dev-server preview tunnel.

No public IP, no open port, no VPN, no tunnel software.

**Requirements:** Node ≥ 23 (the CLI ships TypeScript and runs it through native type stripping),
and `claude` installed and signed in on this machine. The SDK reuses that login — **no API key
needed** (verified in practice).

## Install

```bash
# try it once
npx @alixex/agents-cli

# or install for real — needed if you want the background service
npm i -g @alixex/agents-cli
agents
```

The first run asks for the relay URL and access key, saves them to `~/.config/agents/config.json`, then
connects and waits for tasks.

To keep it running — the machine has to stay online while you are out:

```bash
agents install     # launchd service (macOS): starts at login, restarts on crash,
                   # independent of any terminal. Remove it with `agents uninstall`.
```

Log: `~/Library/Logs/agents.log`.

Install globally before `agents install`. The generated plist points at the directory the CLI
was launched from, and an `npx` run lives in a cache directory that npm may prune — the service
would then silently stop coming back. Two more implementation details of that plist, both
learned the hard way: it runs the **absolute path** of the node that installed it (never `npx` —
under launchd stdin is `/dev/null`, so the first prompt hangs forever), and it pipes through
`tee` rather than using `StandardOutPath`, because Node block-buffers into a file and the log
would stay empty.

## Commands

```bash
agents            # run: connect and wait for tasks (default)
agents status     # what this machine is configured to do; --json for scripts
agents fleet-init # seed ~/.config/agents/fleet from templates/fleet (idempotent)
agents install    # install the background service
agents uninstall  # remove it
agents help       # full reference
agents version
```

Exit codes: `0` success · `1` runtime failure · `2` bad usage or missing configuration.
`agents status --json` prints a machine-readable snapshot (relay URL, where each value came
from, remembered sessions, fleet seed/autonomy, service state) and never prints the access key.

### Fleet workbench (optional)

```bash
agents fleet-init
agents status          # fleet: onboarding (~/.config/agents/fleet)
```

After seeding, `agents run` (or the launchd service) starts a routines/medic tick beside the
relay socket. Raise autonomy in `~/.config/agents/fleet/config.json`:

```json
{ "autonomy": { "level": "assisted" }, "judge": { "enabled": true } }
```

`assisted` / `autonomous` may auto-answer **business** choice cards with the recommendation.
Hard-gate cards (merge, force-push, …) still need a tap; `gh repo delete` / secrets / `rm -rf`
never unlock. Ordinary Claude asks still follow this machine's `~/.claude/settings.json`.
See the root [README fleet section](../../README.md#fleet-optional).

### ACP harnesses (magpie-style)

The phone **must pick an agent** before every dispatch. The built-in name `claude` uses the
Claude Agent SDK on this machine. Extra agents speak [ACP](https://agentclientprotocol.com)
over stdio — same adapters magpie wires (`@agentclientprotocol/codex-acp`,
`claude-agent-acp`, `pi-acp`, plus `opencode acp` / `goose acp`). Merge
[`templates/harnesses.example.json`](../../templates/harnesses.example.json) into this file's
`harnesses` block; install the npm adapters globally when needed. Credentials stay in each
agent's own home (`~/.claude`, `~/.codex`, …).

Set `AGENTS_URL` and `AGENTS_KEY` in the environment to configure without prompting. When
stdin is not a terminal — a service, a CI job, another agent — those two are required: the CLI
exits with code 2 and an explanation rather than waiting for an answer nobody can give.

## Configuration — `~/.config/agents/config.json`

```json
{
  "url": "https://agents.xxx.workers.dev",
  "key": "…",
  "name": "mac-mini",
  "projects": ["/Users/me/dev/proj-a", "/Users/me/dev/proj-b"]
}
```

- **`projects`** (optional, empty by default): the directory choices offered when dispatching a
  task from the phone. Leave it out and you type the path instead. These paths are reported to
  the relay with `cli.hello` and stored there, and they usually contain your username — whether
  to expose them is your call, so nothing is filled in for you.
- Staying connected: see `install` above. It reconnects automatically, and starting a second
  instance on the same device replaces the first.

That is the whole file. There is nothing here about permissions, tools, models or memory —
and that is the point.

## Permissions, memory and everything else

There is **one** configuration, and it is not this one. A remote session is an ordinary local
session: it reads your `~/.claude/settings.json`, the project's `.claude/settings*.json`, your
`CLAUDE.md`, your MCP servers, your hooks, your skills and your slash commands, exactly as the
`claude` CLI and the editor extension do, and it writes to the same
`~/.claude/projects/<project>/<session>.jsonl` transcripts they write.

So:

| If your machine is set to…                              | A session dispatched from your phone…             |
| ------------------------------------------------------- | ------------------------------------------------- |
| prompt for permission (the default)                     | asks **on your phone** instead of in the terminal |
| `"permissions": { "defaultMode": "bypassPermissions" }` | runs unattended, same as local                    |
| a `permissions.deny` rule                               | obeys it — agents cannot and does not override it |
| auto-memory enabled                                     | writes memory, same as local                      |

Want remote to be more careful than local? Change the machine's claude settings. Adding a
second place to configure this was tried and removed: two sources of truth meant nobody could
tell which one was in force, and the remote one silently won.

The only thing agents adds is the **transport** for an approval — the prompt appears on your
phone rather than in a terminal you cannot reach. An approval nobody answers within 30 minutes
is treated as a denial, so a forgotten prompt cannot pin a session open forever.

## Session persistence

- Event history lives in the relay's SQLite, independent of the device, replayable at any time.
- The agents-session → SDK-session map is stored in `~/.config/agents/sessions.json` (most recent 200).
  After a CLI restart, a message for an old session **revives and resumes it** with its context.
- Permission requests do not survive a restart: anything pending is dropped, and sending the
  message again re-triggers it.

## You need your own relay

There is no shared service to sign up for, and no relay URL is built into this package. Every
user deploys their own — it takes about two minutes and runs on Cloudflare's free plan. See
the [project README](https://github.com/chaxus/agents#setting-it-up).

Pointing this CLI at somebody else's deployment does not work: the access key is that
deployment's `AGENTS_KEY`, so the handshake comes back `401` and the CLI **stops rather than
retrying**, and tells you so. (Retrying a key that will never be accepted only buries the real
message and pesters a stranger's relay.)

That single key is also the whole identity model, which cuts both ways: anyone holding it can
see your machines and dispatch tasks to them. Treat it like an SSH private key — do not paste
it into an issue, a screenshot or a shared config.

## Security

This CLI lets a remote agent run commands and edit files on your machine. Deploy it with the
same care you would an exposed SSH port — see
[SECURITY.md](https://github.com/chaxus/agents/blob/main/SECURITY.md).

## License

MIT. Part of [agents](https://github.com/chaxus/agents).
