# 2026-11-11 · noop 下一刀：提案批 · shadow · medic 自愈 · decide 桥 · Push 加密投递

Status: implemented

> 母决策：[自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> 前序：[noop 表面补齐](./2026-11-11-noop-full-surface.md)、[门禁对齐](./2026-11-11-fleet-gates-align-noop.md)。

## 做了什么

| 面           | 落地                                                                                                                                                                                                       |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 提案批       | onboarding 下 routine 不再只 journal：写入 `tasks/T-*.md`（`status: proposed`），到期/`≥5` 时开 `P-xxxx` 决策卡                                                                                            |
| Shadow judge | 开卡时（或 tick 补）写入 `shadowVerdict` / `shadowAnswer`（跟 recommendation；无则 `hold`）；主人答题后 `learnFromOwnerAnswer` 记 `shadowAgree`，覆盖推荐时追加 `memory/lessons.md`                        |
| Medic        | 缺目录就建；缺种子文件从 `templates/fleet` 补齐，不覆盖已有内容                                                                                                                                            |
| decide 桥    | `agents decide` 解析 P-xxxx → 任务 open/rejected；带 `choiceId`/`sessionId` 的 D-xxxx 写入 `decisions/spool/`，运行中的 daemon 在 tick 里 `answerChoice`；会话 `choice` 事件镜像到 `decisions/open/D-*.md` |
| Web Push     | Worker 内 Web Crypto 实现 RFC8291 `aes128gcm` + RFC8292 VAPID；只向已知推送主机发；404/410 删订阅；可选 `VAPID_SUBJECT`                                                                                    |

## 刻意未做 / 下一刀

- LLM 真 judge（现 shadow 只跟 recommendation，不另起模型）
- DO task lease、CF `TARGET`/shed 额度门禁
- 自治升级提案、guest、MCP 与 brain 共用
- Channel 当第二套主会话

## 被否决

| 方案                                   | 否决理由                                                       |
| -------------------------------------- | -------------------------------------------------------------- |
| 依赖 Node `web-push` / `nodejs_compat` | 与「Worker 无 Node crypto」纪律冲突；Web Crypto 自包含即可     |
| `agents decide` 直连中继 HTTP 答题     | CLI 无 cookie 会话；本地 spool + daemon 排水更贴「真相在设备」 |
| medic 覆盖已改的 Markdown              | 会抹掉主人编辑；只补缺失                                       |
| 允许任意 subscription endpoint         | Worker 会被当成 SSRF 出口                                      |
