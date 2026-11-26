# 2026-11-11 · noop 收尾刀：judge · 升级提案 · DO lease · TARGET shed

Status: implemented

> 母决策：[自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> 前序：[noop 下一刀](./2026-11-11-noop-judge-push-bridge.md)。

## 做了什么

| 面       | 落地                                                                                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Judge    | `buildJudgePrompt` / `parseJudgeOutput` / lessons 启发式；可选 `judge.command`（stdin→stdout）；tick 写 shadow + `memory/judge-feedback.md` |
| 升级     | `shouldProposeGraduation`（0.9 / ≥10 / 80%）；开 `kind: graduation` 卡；`agents decide A` 才改 `config.json`                                |
| 记分     | 关闭决策写 `answeredBy: owner`，`judgeAccuracy` 才能吃到样本                                                                                |
| DO lease | `task_leases` 表 + `fleet.lease` / `fleet.lease.res`；CAS claim/renew/release                                                               |
| TARGET   | `budget_day` 计数；push / history 超 `BUDGET_TARGET_RATIO` 则 shed；**事件落盘永不 shed**                                                   |

## 刻意未做 / 下一刀

- Guest 角色与 MCP 工具面挂到 brain（配置占位仍在 `config.toml`）
- ~~自动把 `open` 任务经 lease 派活~~ → 已接：`fleetTick` 列 `status: open`、可选 `claimLease`、`dispatch` 后标 `active`（见 `apps/cli/src/fleet/open-tasks.ts`）
- Judge 默认调用 Agent SDK 会话（太重；用可选本地 command）
- Cursor Agent 作为会话 harness（Noop 聊天脑已支持；agents 会话侧等 ACP 适配器）

## 被否决

| 方案                                             | 否决理由                                                 |
| ------------------------------------------------ | -------------------------------------------------------- |
| 超 TARGET 丢弃事件 append                        | 会话真相不能为了额度消失；只 shed 推送与历史重放         |
| 升级卡由 judge/architect 直接改 `autonomy.level` | 与 architect 档案「Never change the level yourself」冲突 |
| `bypassPermissions` 换少打扰                     | 已否决多次                                               |
