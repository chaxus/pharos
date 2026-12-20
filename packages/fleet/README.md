# `@alixex/agents-fleet`

Pure logic for the autonomous team layer: graduated autonomy, decision-card
parsing, auto-choice, and hard gates. No DOM, no wrangler, no session host.

**Architecture choice:** agents keeps the realtime control plane (WSS + DO +
`canUseTool`); this package ports noop's _team brain_ semantics. See
[`notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md`](../../notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md).

**Gates (noop-aligned):** `APPROVABLE_GATES` unlock for one run after an owner
tap; `ALWAYS_GATES` and `[gates].extra` never unlock. agents applies them inside
`canUseTool` — not via `bypassPermissions` / `allowedTools`.

Seed Markdown for a new fleet data directory lives in [`templates/fleet`](../../templates/fleet).

Helpers adapted from [huacnlee/noop](https://github.com/huacnlee/noop) (MIT).

Published alongside `@alixex/agents-cli` so the device binary can import gates
without depending on a private workspace package.
