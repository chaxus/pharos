# 2026-12-13 — Worktree Lifecycle, WebAuthn Passkeys, Optional Control-Plane E2E & Local Terminal Adoption

## Summary

Closed all four remaining ADE gaps in Pharos while keeping the Cloudflare Worker lean (~30 KiB gzip), zero external crypto dependencies, and every non-test file under 500 lines:

1. **One-Click Worktree Lifecycle (`Open PR` / `Merge` / `Clean`)**
   - `packages/protocol/src/control.ts`: Added `worktree.info`, `worktree.pr`, `worktree.merge`, `worktree.clean` device queries & responses.
   - `apps/cli/src/worktree.ts`, `device-query.ts`, `test/worktree.test.ts`: Added strict `pharos/*` + `worktrees/` confinement checks before inspecting, opening a GitHub PR via `gh`, merging into the base branch, or removing the worktree + branch.
   - `apps/client-nsh/components/WorktreeBar.tsx` & `SessionView.tsx`: Added inline worktree status bar with confirmation-guarded `Open PR`, `Merge`, and `Clean` actions.
2. **Zero-Dependency WebAuthn Passkeys (Face ID / Touch ID)**
   - `apps/relay-cf/src/passkey-store.ts`, `passkeys.ts`, `directory.ts`, `index.ts`, `test/passkeys.test.ts`: Added `passkeys` and `passkey_challenges` SQLite tables in the `Directory` DO, pure Web Crypto ES256 (P-256) signature verification (with ASN.1 DER → P1363 conversion), single-use challenge consumption, replay protection, and `/api/passkey/*` routes.
3. **Optional Control-Plane E2E Encryption (AES-256-GCM)**
   - `packages/protocol/src/e2e.ts`: Shared Web Crypto AES-256-GCM helpers for sealing/opening `SessionEvent` (`kind: 'e2e'`) and prompts (`e2e:v1:<iv>:<ct>`).
   - `apps/cli/src/config.ts`, `index.ts`, `test/e2e.test.ts`: Added optional `e2eKey` (`AGENTS_E2E_KEY`) encrypting sensitive session events before leaving the device and decrypting incoming encrypted prompts locally.
   - `apps/client-nsh/lib/app-store.ts` & `components/SecurityPanelSection.tsx`: Local-only E2E passphrase storage with transparent encrypt-on-send and decrypt-on-receive, plus Passkey management UI inside `AccessPanel`.
4. **Local Terminal Adoption (`herdr` / `tmux`)**
   - `apps/cli/src/terminal-adopt.ts`, `device-query.ts`, `test/terminal-adopt.test.ts`: Added `term.list`, `term.capture`, and `term.send` auto-detecting running `herdr` and `tmux` panes (gracefully returning `[]` when neither is installed).
   - `apps/client-nsh/components/LocalTerminalsSection.tsx` & `ScreenPanel.tsx`: Added remote pane scanner, scrollback viewer, and command sender.
5. **UI Polish**
   - `apps/client-nsh/App.tsx`, `Sidebar.tsx`, `QuickChatBar.tsx`: Centered `max-w-3xl` home spine, live online machines badge strip, clickable starter prompts, auto-selected default harness, and pill-refined composer.
