# @alixex/agents-cli — the device CLI

[简体中文](./README.zh-CN.md)

The only thing you install on a machine. It dials **out** to your
[agents](https://github.com/chaxus/agents) relay, and when a task arrives it hosts the session
locally through the Claude Agent SDK: messages stream back to the web console, tool calls that
need permission are parked until you approve them from your phone, and the same connection
carries the dev-server preview tunnel.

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
agents install    # install the background service
agents uninstall  # remove it
agents help       # full reference
agents version
```

Exit codes: `0` success · `1` runtime failure · `2` bad usage or missing configuration.
`agents status --json` prints a machine-readable snapshot (relay URL, where each value came
from, remembered sessions, service state) and never prints the access key.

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
- **`allowedTools`** (optional, unset by default): tools to auto-approve. Beware the name —
  these entries do not _restrict_ anything. Each one approves that tool outright **before**
  agents's approval prompt is consulted, and it overrides deny rules in your own settings
  files. Left unset, a remote session obeys exactly the permission rules a local one does.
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

## Session persistence

- Event history lives in the relay's SQLite, independent of the device, replayable at any time.
- The agents-session → SDK-session map is stored in `~/.config/agents/sessions.json` (most recent 200).
  After a CLI restart, a message for an old session **revives and resumes it** with its context.
- Permission requests do not survive a restart: anything pending is dropped, and sending the
  message again re-triggers it.

## Security

This CLI lets a remote agent run commands and edit files on your machine. Deploy it with the
same care you would an exposed SSH port — see
[SECURITY.md](https://github.com/chaxus/agents/blob/main/SECURITY.md).

## License

MIT. Part of [agents](https://github.com/chaxus/agents).
