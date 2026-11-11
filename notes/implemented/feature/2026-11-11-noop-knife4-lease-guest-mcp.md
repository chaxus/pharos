# 2026-11-11 · noop 第 4 刀：lease 派活 · guest · MCP↔brain · 文档漂移

Status: implemented

> 母决策：[自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> 前序：[judge/lease/budget](./2026-11-11-noop-judge-lease-budget.md)。

## 做了什么

| 面         | 落地                                                                                                       |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| Lease 派活 | tick 扫 `status: open` 任务 → `fleet.lease` claim → `dispatch`；单机离线合成 ok；多机靠 DO CAS             |
| Guest      | `host.role` / `caps`；guest 不可 graduation 写 config、不可 `gateOverride`；只抢 `trust: low` 或 caps 命中 |
| MCP↔brain  | `agents mcp-fleet` stdio；Claude `mcpServers` + ACP `mcpServers` 共用 handlers；`brain.mcp: false` 关闭    |
| 文档       | 架构笔记去掉「Web Push 仍待」；UX 笔记指向已落地篇                                                         |

## 刻意未做 / 下一刀

- magpie 式读历史 consent / 作用域 key
- Judge 默认走 Agent SDK 会话（仍用启发式 + 可选 command）

## 被否决

| 方案                                | 否决理由                                                 |
| ----------------------------------- | -------------------------------------------------------- |
| guest 用 `bypassPermissions` 换安静 | 已否决；guest 只收紧，不放宽                             |
| Channel 当第二套主会话              | 已否决；mid-turn 审批必须走 WSS                          |
| 无 seed 时也注入 mcpServers         | 会弄脏 session 四选项钉死测试；空 fleet 配置表示无 brain |
