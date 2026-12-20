# Fleet templates

Seed files copied into `~/.config/agents/fleet/` by `agents fleet-init`. Existing files
are never overwritten — agents and memory evolve on the machine.

```bash
agents fleet-init
# then keep agents run / agents install up; edit config.json to raise autonomy
```

Runtime knobs live in `config.json` (JSON). Human-facing policy and profiles stay Markdown /
TOML in this tree. Adapted from [huacnlee/noop](https://github.com/huacnlee/noop) (MIT). See
[`notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md`](../../notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md)
and the root README [Fleet section](../../README.md#fleet-optional).
