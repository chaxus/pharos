# @alixex/tether-agent — the device CLI

The only thing you install on a machine. It dials **out** to your
[tether](https://github.com/chaxus/tether) relay, and when a task arrives it hosts the session
locally through the Claude Agent SDK: messages stream back to the web console, tool calls that
need permission are parked until you approve them from your phone, and the same connection
carries the dev-server preview tunnel.

No public IP, no open port, no VPN, no tunnel software.

**Prerequisite:** `claude` is installed and signed in on this machine. The SDK reuses that
login — **no API key needed** (verified in practice).

## Usage

```bash
# from a checkout of the repo
pnpm --filter tether-agent start
# the first run asks for the relay URL and key, saves ~/.tether.json, then connects

# keep it running (recommended — the machine has to stay online while you are out):
cd apps/cli && npx tsx src/index.ts install
# a launchd service: starts at login, restarts on crash, independent of any terminal.
# log: ~/Library/Logs/tether.log · remove it with `... uninstall`
```

Implementation note for the service: the plist runs the absolute path of the node that
installed it, executing TypeScript directly (Node ≥ 23). Never `npx` — under launchd stdin is
`/dev/null`, so the first time npx wants to ask anything it hangs forever.

## Commands

```bash
tether            # run: connect and wait for tasks (default)
tether status     # what this machine is configured to do; --json for scripts
tether install    # install the background service
tether uninstall  # remove it
tether help       # full reference
tether version
```

Exit codes: `0` success · `1` runtime failure · `2` bad usage or missing configuration.
`tether status --json` prints a machine-readable snapshot (relay URL, where each value came
from, remembered sessions, service state) and never prints the access key.

Set `TETHER_URL` and `TETHER_KEY` in the environment to configure without prompting. When
stdin is not a terminal — a service, a CI job, another agent — those two are required: the CLI
exits with code 2 and an explanation rather than waiting for an answer nobody can give.

## Session persistence

- Event history lives in the relay's SQLite, independent of the device, replayable at any time.
- The tether-session → SDK-session map is stored in `~/.tether-sessions.json` (most recent 200).
  After a CLI restart, a message for an old session **revives and resumes it** with its context.
- Permission requests do not survive a restart: anything pending is dropped, and sending the
  message again re-triggers it.

## Configuration — `~/.tether.json`

```json
{
  "url": "https://tether.xxx.workers.dev",
  "key": "…",
  "name": "mac-mini",
  "projects": ["/Users/me/dev/proj-a", "/Users/me/dev/proj-b"],
  "allowedTools": ["Read", "Glob", "Grep", "WebFetch", "WebSearch", "TodoWrite", "Task"]
}
```

- **`projects`** (optional, empty by default): the directory choices offered when dispatching a
  task from the phone. Leave it out and you type the path instead. These paths are reported to
  the relay with `cli.hello` and stored there, and they usually contain your username — whether
  to expose them is your call, so nothing is filled in for you.
- **`allowedTools`**: tools that may run unattended (read-only ones by default). Anything not
  listed — `Bash`, `Edit`, `Write`… — is pushed to the browser and waits for your approval.
- **`permissionMode`** (optional): unset means **follow this machine's own claude settings**,
  read in order from `<project>/.claude/settings.local.json` → `<project>/.claude/settings.json`
  → `~/.claude/settings.json` (`permissions.defaultMode`). The project level may only _tighten_
  it, never escalate: that file is committed to a repository, and cloning a repository must not
  grant approval-free execution on your machine. Setting it explicitly overrides everything.
- Staying connected: see `install` above. It reconnects automatically, and starting a second
  instance on the same device replaces the first.

## Choosing a permission mode

| What you want                                                            | Configuration                           |
| ------------------------------------------------------------------------ | --------------------------------------- |
| Exactly what typing `claude` locally would do (recommended)              | leave `permissionMode` unset            |
| Approve every step from the phone                                        | `"permissionMode": "default"`           |
| Allow everything remotely (**anyone with the key can execute anything**) | `"permissionMode": "bypassPermissions"` |

At session start the CLI prints the mode actually in effect and where it came from, e.g.
`permission mode bypassPermissions (from user)` — check the log when in doubt.

## License

MIT. Part of [tether](https://github.com/chaxus/tether).
