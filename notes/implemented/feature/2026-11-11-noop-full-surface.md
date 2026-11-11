# 2026-11-11 · noop 表面补齐：CLI · Push · Channels · Memory

Status: implemented

> 母决策：[自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)、[控制台 UX](./2026-11-11-noop-ux-console.md)。

## 做了什么

| 面                | 落地                                                                                                                       |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------- |
| CLI               | `agents doctor` / `tick` / `add` / `decide`（noop 同款入口；tick 离线只 journal）                                          |
| Fleet 文件        | `fleet.list` / `read` / `write` 设备查询；路径限制在 fleet 根下                                                            |
| Channels          | `fleet/channels/` + 看板 Channels 区 + 设置里编辑                                                                          |
| Memory / Policies | 设置「Memory · Channels · Policies」读写设备 Markdown                                                                      |
| Web Push          | 订阅表、`/api/push/{vapid,subscribe,unsubscribe,answer}`、SW `push`/`notificationclick`；无 VAPID 时订阅可存、加密投递跳过 |

同分支还带上此前未合并的 CI deploy workflow 与 noop UX 控制台改动。

## 刻意未做 / 下一刀

- Worker 内完整 RFC8291 加密投递（需 Worker 安全的 webpush 实现；现已留 VAPID 门闩与订阅存储）
- Channel 作为主会话替代（仍是主题文件 + 设置编辑，不是第二套 agent）
- `agents decide` 与线上 `choice.answer` 自动桥接（本地决策文件 vs 会话卡仍分开）

## 被否决

| 方案                     | 否决理由                              |
| ------------------------ | ------------------------------------- |
| 用 Node `web-push` 包    | workerd 无 Node crypto；不能进 Worker |
| Channel 用文件同步换 WSS | 已否决；mid-turn 审批必须走实时总线   |
| doctor 打印 AGENTS_KEY   | status 同规；密钥不得进日志           |
