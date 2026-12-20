# Changelogs — process notes

Process log for Pharos engineering work: why, options considered, what changed, what broke, how we verified, and what remains.
Code and git history hold the result; this folder holds the path. Architectural decisions and long-lived RFCs remain in [`notes/`](../notes/README.md).

## Naming

`YYYY-MM-DD-<english-kebab-summary>.md` — date is when the work landed (or was finished on the branch).

## Structure per entry (exhaustive)

1. **Background** — why; starting state; prior related notes
2. **Thinking** — options table; Chosen / Rejected / Deferred with reasons
3. **What we did** — files and design at path level
4. **Problems** — every pitfall encountered, root cause, and fix
5. **Verification** — commands and outcomes; what was not tested
6. **Leftovers** — unfinished work, known gaps, next steps

**Never put secrets or personal identifiers in changelogs:** no API tokens, `AGENTS_KEY` values, private deployment domains, personal emails, or local absolute paths (`/Users/<name>/...`).

## Index

| Date       | File                                                                                                                       | One line                                                                                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-20 | [v0.1.0-release-ade-and-schedules](2026-12-20-v0.1.0-release-ade-and-schedules.md)                                         | Consolidate v0.1.0 release: 3-pane ADE Inspector, Cmd+K palette, recurring cron schedules, Artifacts WebView, remote screenshot, version bump & metadata cleanup                                 |
| 2026-12-13 | [worktree-passkey-e2e-terminal-adoption](2026-12-13-worktree-passkey-e2e-terminal-adoption.md)                             | Close all 4 ADE gaps: one-click Worktree PR/Merge/Clean, zero-dep WebAuthn Passkeys, optional AES-256-GCM control-plane E2E, `herdr`/`tmux` terminal adoption & UI polish                        |
| 2026-12-13 | [worktree-profiles-and-ade-upgrades](2026-12-13-worktree-profiles-and-ade-upgrades.md)                                     | Add Git Worktree parallel session isolation (`herdr`-style), Provider Profile chips (`magpie`-style), `omp` ACP preset, in-app 60s magic-link generator & Web Push VAPID status                  |
| 2026-12-13 | [fix-deploy-workflow-and-readback-url](2026-12-13-fix-deploy-workflow-and-readback-url.md)                                 | Fix invalid `secrets.*` expression in `deploy.yml` `if:` condition and update `AGENTS_READBACK_URL` variable to current Pharos deployment                                                        |
| 2026-12-08 | [open-source-privacy-hardening](2026-12-08-open-source-privacy-hardening.md)                                               | Make `GA4_MEASUREMENT_ID` strictly opt-in via env var, scrub git author metadata to noreply, and prune stale remote branches                                                                     |
| 2026-12-06 | [pharos-nsh-multiplatform-subaccounts-and-magic-login](2026-12-06-pharos-nsh-multiplatform-subaccounts-and-magic-login.md) | 6-platform `nsh` client, native `cursor-agent` + `HarnessRegistry`, `deepseek-harness` UX, built-in `phk_…` sub-accounts, `noop`-style root console, and `agents open` one-time magic login + QR |
