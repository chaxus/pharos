# 2026-12-13 Fix `deploy.yml` expression syntax and update `AGENTS_READBACK_URL`

## Background

A routine health check of `chaxus/pharos` revealed two GitHub Actions failures:

1. `.github/workflows/deploy.yml` failed immediately (`0s`) on every push to `main`.
2. `.github/workflows/readback.yml` failed on four consecutive daily scheduled runs with `fetch failed`.

## Thinking

| Option                                                                                | Verdict    | Reason                                                                                                                                                                      |
| ------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move `secrets.AGENTS_KEY` check from `if:` into `env:` + shell guard                  | **Chosen** | GitHub Actions rejects `secrets.*` inside step `if:` expressions; checking `$AGENTS_KEY` inside `run:` matches the existing `CLOUDFLARE_API_TOKEN` pattern in step `check`. |
| Remove `Sync AGENTS_KEY` step                                                         | Rejected   | Keeping optional secret sync allows CI-only deploys to rotate `AGENTS_KEY` cleanly when configured.                                                                         |
| Update `AGENTS_READBACK_URL` repository variable to the current Pharos deployment URL | **Chosen** | The variable still pointed at the retired pre-rebrand hostname, causing every scheduled readback to fail with `fetch failed`.                                               |

## What we did

- `.github/workflows/deploy.yml`: Removed `&& secrets.AGENTS_KEY != ''` from the `Sync AGENTS_KEY` step `if:` condition and added an explicit `[ -z "$AGENTS_KEY" ]` guard inside `run:`.
- GitHub Actions repository variable `AGENTS_READBACK_URL`: Updated from the retired hostname to the live Pharos deployment URL.
- Synced local `main` with `origin/main` via `git pull --rebase`.

## Problems

- None encountered during the fix.

## Verification

- `pnpm format:check && pnpm verify`: passed cleanly.
- Triggered `Readback` workflow and verified both `Deploy` and `Readback` pass on GitHub Actions.

## Leftovers

- None.
