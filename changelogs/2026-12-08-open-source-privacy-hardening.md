# 2026-12-08 · Open-Source Privacy Hardening & History Scrub

## 1. Background

Before keeping `chaxus/pharos` public as a reusable MIT template, we audited the repository and its git history for personal identifiers, hardcoded telemetry IDs, and leftover pre-rename branches.

## 2. Thinking & Evaluation

| Option                                                                                      | Verdict    | Rationale                                                                                        |
| ------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------ |
| Make `GA4_MEASUREMENT_ID` strictly opt-in via environment variable with no default fallback | **Chosen** | Ensures third-party self-hosters never accidentally send analytics to the author's GA4 property  |
| Rewrite git history to strip personal emails/identities and prune stale remote branches     | **Chosen** | Keeps public commit metadata on GitHub's noreply address and removes obsolete pre-split branches |

## 3. What We Did

- Removed the hardcoded default GA4 measurement ID fallback in `relay-cf` so analytics only activate when `GA4_MEASUREMENT_ID` is explicitly configured via environment variable (`4e54c10`).
- Rewrote commit metadata to `chaxus <92639172+chaxus@users.noreply.github.com>` and pruned stale remote branches on `origin`.

## 4. Problems

- None.

## 5. Verification

- Verified `git log` author/committer emails across `main` use only GitHub's noreply address.
- Verified `relay-cf` builds cleanly with zero hardcoded GA4 measurement IDs in source.

## 6. Leftovers

- None.
