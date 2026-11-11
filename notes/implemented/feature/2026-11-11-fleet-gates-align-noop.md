# 2026-11-11 · Fleet 门禁对齐 noop（APPROVABLE / ALWAYS）

Status: implemented

> 母决策：[2026-11-09 自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> 权限事后：[2026-08-02 第一天](../../postmortem/2026-08-02-first-day-in-production.md)。

## 做了什么

把 noop `src/gates.ts` 的门禁语义原样落进 `@alixex/agents-fleet`，并接到 CLI `canUseTool`：

| 集合       | 内容                                                          | override 后            |
| ---------- | ------------------------------------------------------------- | ---------------------- |
| APPROVABLE | merge / approve / release / force-push / push main / publish… | 放开（本 SessionHost） |
| ALWAYS     | `gh repo delete` / `gh secret` / `rm -rf /                    | ~`                     | **仍拒** |
| extra      | owner 自加                                                    | **仍拒**               |
| REST       | `gh api repos/…` 礼仪                                         | 放开                   |

另：`maybeAutoAnswer` 只自动答业务卡；门禁卡必须人点。`agents fleet-init` + tick/medic 骨架 + 控制台一句话 goal（`task.new.goal`）。

## 批命令 / 点决策 / 能不能全部自动

| 说法     | 是什么                                              | 谁说了算                                              |
| -------- | --------------------------------------------------- | ----------------------------------------------------- |
| 批命令   | 本机 Claude「ask」工具审批（`canUseTool` 普通路径） | `~/.claude/settings`；想少问就在本机改 allow / bypass |
| 点决策   | 选择卡：业务选项，或 APPROVABLE 硬门禁              | fleet 自治级别 + 门禁列表                             |
| 全部自动 | onboarding → assisted → autonomous                  | owner 改 `fleet/config.json`；ALWAYS 永远不自动       |

不采用 noop 的 `bypassPermissions`：那会覆盖本机配置，本仓库已删过两次。

## 被否决的方案

| 方案                                                            | 否决理由                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 用 `bypassPermissions` + `--disallowedTools` 整段抄 noop runner | 与「远程=本机」和第一天事后冲突；安静应来自决策分层                            |
| override 清空全部门禁（含 ALWAYS）                              | noop 已证伪：卡不记录批准了哪条，delete/secret/rm 不能被一张卡捎带放开         |
| 自治级别自动答门禁卡                                            | 与 noop「risky steps come to you」同构；自动答只会误伤（当前门禁卡推荐还是 B） |
