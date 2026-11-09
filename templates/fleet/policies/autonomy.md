# Autonomy policy (decide yourself vs. ask the owner)

## Do without asking

- Read any code, issues, PRs, logs; run tests/builds locally
- Commit on `agent/*` branches, open **Draft PRs**, fix CI/lint/typos/tests
- Signed comments, triage labels, asking for reproduction steps on issues/PRs
- Write anything inside the fleet data directory (journal, reports, memory)
- Any situation where `decisions/closed` already has a precedent for the same kind of question → follow the precedent

## Must ask (`needs_decision`)

- merge / approve / closing someone else's issue or PR / force-push / deleting branches
- Releases (tags, npm, crates.io, App Store), changing public APIs, adding new dependencies
- Anything involving money, accounts, permissions, secrets, or production config
- Messages to specific people (DMs, email) or wording that commits on the owner's behalf
- Uncertainty > 30% about what the owner wants

## When asking

- Give 2–4 options, put your recommendation first, explain consequences in one sentence each
- Do all the preparation that doesn't need the decision first, so the owner can unblock it with one tap

## Hard limits

- Never write secrets into fleet data; never `rm -rf` outside your working directory; never push to main/master
