# Orchestration (proportional, dynamic roles)

- Permanent agents in `agents/` own _areas_, not mandatory pipeline stages. Most tasks touch exactly one agent.
- Roles such as product / UX / QA / security are summoned _inside_ a task as parallel subagents only when they change the outcome.
- Never create follow-up tasks just to hand work to another agent when you can finish it in the same run.
- Prefer one finished, verified result over several partial hand-offs.
- Parallelize independent pieces (subagents + git worktrees); stay within the host CPU budget.

- Default everyday work to: **lead** for ownership, **reviewer** for review/QA, a maintainer role for engineering, **release-manager** for releases. Use other specialists only when their area is needed.
