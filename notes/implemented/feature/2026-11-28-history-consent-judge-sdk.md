# 2026-11-28 · magpie 历史 consent · Judge SDK 可选

Status: implemented

> 母决策：[自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> 并列：[手机派活补齐](./2026-11-28-phone-ops-models-push.md)。

## 做了什么

| 面              | 落地                                                                                                                                                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| History consent | `agents history-grant [--rotate]` → `~/.config/agents/history-token`（0600）；协议 `log.index` / `log.read` / `usage.stats` 可选 `token?: string`；设备常量时间比对；未配置提示跑 grant，错/缺 → `history access not granted` |
| 例外            | `fleet.list` / `read` / `write` **不过** history token（工作台 ≠ 拉 transcript）                                                                                                                                              |
| 控制台          | Logs 遇含 `history access` 的错误时 prompt；token 存 localStorage；`withHistoryToken` 自动附带                                                                                                                                |
| Judge SDK       | `judge.sdk?: boolean`（默认关）；chain：`command` →（若 sdk）Agent SDK 一次性 `query()`（无工具、不传 permissionMode/allowedTools/settingSources）→ 启发式；`source` 增 `'sdk'`                                               |

权威 transcript 仍在设备；这把锁挡的是浏览器经 relay 拉完整日志 / 用量。

## 刻意未做

- 用共享 `AGENTS_KEY` 当历史 token（作用域不够；应可单独铸造与轮换）
- Judge 默认开 SDK（成本高；失败须能回落启发式）
- Cursor IDE 作 harness

## 被否决的方案

| 方案                                       | 否决理由                                                     |
| ------------------------------------------ | ------------------------------------------------------------ |
| 浏览器 ToS / 登录当历史 consent            | 信任边界在设备，不在页面；magpie 作用域 key 的本意是本机铸造 |
| 用共享 `AGENTS_KEY` 兼作历史授权           | key 已用于整机控制面；日志/用量是另一档敏感度                |
| Judge 传 `permissionMode` / `allowedTools` | 远程=本机；已否决两次                                        |
| fleet 文件读写也挂 history token           | tick / MCP 频率高，语义是工作台不是「拉别人 transcript」     |
