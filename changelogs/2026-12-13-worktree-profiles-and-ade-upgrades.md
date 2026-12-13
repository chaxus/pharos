# 2026-12-13 Git Worktree parallel isolation, Provider Profile picker, `omp` preset & in-app magic link / push status

## Background

Comparing Pharos against the 2026 ADE landscape (`herdr`, `alma`, `omp`, `magpie`, `noop`) highlighted four high-leverage improvements:

1. Parallel agents in the same repository collide without Git Worktree isolation (`herdr` pattern).
2. Devices already advertised Provider Profiles (`magpie` / DeepSeek / Ollama), but the 6-platform `nsh` client lacked a profile picker in `QuickChatBar`.
3. `templates/harnesses.example.json` lacked an `omp` (Oh My Pi) ACP preset.
4. Logged-in Web/desktop users could not yet mint a 60s one-time sign-in link for their phone or check Web Push VAPID readiness directly from `AccessPanel`.

## Thinking

| Option                                                                                         | Verdict                                   | Reason                                                                                                                                                                            |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Place worktrees inside `~/.config/agents/worktrees/<repo>-<tag>` vs. inside repo `.worktrees/` | **Chosen: `~/.config/agents/worktrees/`** | Never leaves untracked directories inside the user's repository; automatically registered in `allowedRoots` so `WorkspaceDrawer` and `fs.read` work inside the isolated worktree. |
| Expose `profiles` chips in `QuickChatBar` vs. build an OAuth proxy like `magpie`               | **Chosen: expose `profiles` chips**       | Zero ToS risk; users running a local `magpie` gateway can plug it in as a normal profile in `~/.config/agents/config.json`.                                                       |
| Add `omp` ACP preset to `templates/harnesses.example.json`                                     | **Chosen**                                | Lets users run Oh My Pi (`omp acp`) through Pharos's existing ACP subprocess layer with zero custom engine code.                                                                  |

## What we did

- **Protocol & Relay**:
  - `packages/protocol/src/control.ts`: Added optional `worktree?: boolean` to `task.new` (`WebToRelayCtl` and `RelayToCli`).
  - `apps/relay-cf/src/hub.ts`: Forwarded `worktree: true` on `task.new` to the device CLI.
- **Device CLI (`apps/cli`)**:
  - Added `apps/cli/src/worktree.ts` and `apps/cli/test/worktree.test.ts` (`createSessionWorktree`, `removeSessionWorktree`).
  - Updated `apps/cli/src/index.ts` to create an isolated `pharos/<shortId>` branch + worktree when `msg.worktree` is set, emit a `system` event with the branch/path, and allow `fs.list`/`fs.read` inside active worktrees.
  - Added `omp` (`Oh My Pi`) preset to `templates/harnesses.example.json`.
  - Added `templates/profiles.example.json` (API-key-backed profiles for Claude, DeepSeek, local Magpie gateway, Grok, Gemini, and Ollama) and documented 2026 provider ToS boundaries in `notes/implemented/feature/2026-12-13-provider-access-and-tos-boundaries.md`.
- **6-Platform Client (`apps/client-nsh`)**:
  - `lib/control-types.ts` & `lib/app-store.ts`: Extended `DispatchPayload` with `profile` and `worktree` and wired both onto `task.new`.
  - `components/QuickChatBar.tsx`: Added `⎇ Worktree` toggle chip and dynamic Provider Profile chips (`Default` + device-advertised profiles).
  - `lib/relay-api.ts`, `lib/i18n.ts`, `components/AccessPanel.tsx`: Added in-app 60s One-Time Sign-In Link generator (`POST /api/login/magic`) and Web Push VAPID readiness indicator (`GET /api/push/vapid`).

## Problems

- None encountered; all typecheck, lint, format, file-size, and unit tests passed.

## Verification

- `pnpm check` (typecheck, `oxlint --deny-warnings`, `prettier --check`, `verify-*`, Relay + CLI + Fleet tests): passed.
- `nsh check apps/client-nsh` & `nsh test apps/client-nsh`: passed.
- Deployed to `https://pharos.chaxus.com` and verified with `pnpm readback`.

## Leftovers

- One-click worktree merge / cleanup action in the Deliverables card.
- Native Passkey (WebAuthn) and mobile QR scanner in `apps/client-nsh`.
