# 2026-11-26 · Noop 对齐：一键安装 · open 派活 · TARGET=1/5

Status: implemented

> 母决策：[自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> 前序：[judge/lease/budget](./2026-11-11-noop-judge-lease-budget.md)。

## 做了什么

| 面        | 落地                                                                                                                                                       |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 一键安装  | 仓库根 `install.sh`：clone/复用 checkout → pnpm → wrangler deploy（可跳过）→ `config.json` → `fleet-init` → `~/.local/bin/agents` → macOS `agents install` |
| open 派活 | `listOpenTasks` + tick 内 `claimLease?` → `dispatch` → `status: active`；每 tick 默认最多 2 个                                                             |
| 预算      | `FREE` / `TARGET`（⅕）常量；默认 `targetRatio: 0.2`；fleet-day 静默仿真断言                                                                                |
| 文档      | 中英 README 推荐一键路径；harnesses 说明 Cursor 与 Noop 聊天脑的边界                                                                                       |

## 仍缺（下一刀）

- Guest、MCP↔brain、magpie consent
- Cursor ACP 会话宿主（手机派 Cursor 会话）

VAPID / systemd / install medic：见 [vapid-systemd-medic](./2026-11-26-vapid-systemd-medic.md)。

## 与 Noop 的边界

本机若已跑 Noop primary，不要并行再装 agents launchd 抢同一支团队——选一个产品面。agents 胜在 WSS/`canUseTool`；Noop 胜在聊天脑与 App Store 客户端。混合架构继续在 agents 仓库长大脑，不整仓替换。

## 被否决

| 方案                                                              | 否决理由                                                    |
| ----------------------------------------------------------------- | ----------------------------------------------------------- |
| 整仓换成 Noop / 停掉 agents 控制面                                | 丢掉 WSS mid-turn 审批与远程=本机；见母决策                 |
| install.sh 静默默认 `dispatch.harness=claude` 即使本机没有 claude | 与「手机不选 harness 就拒派」同构；只在检测到 binary 时写入 |
| 把 TARGET 调到 FREE 全额                                          | 账号与其他项目共享；对齐 Noop ⅕                             |
| 本机同时装 Noop + agents 两套 launchd 当主控                      | 双舰队互相抢任务与注意力；文档明确二选一                    |
