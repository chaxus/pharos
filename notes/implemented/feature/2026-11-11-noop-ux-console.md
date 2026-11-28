# 2026-11-11 · 控制台对齐 noop 交互（打断预算 + 主页手势）

Status: implemented

> 母决策：[自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> 对照：[huacnlee/noop](https://github.com/huacnlee/noop) 的 `app/App.tsx` / `notify.ts` / 决策卡闭环。

## 做了什么

把控制台从「设备 × 会话矩阵」往 noop 的主人手势收一轮：

| 表面   | 变化                                                                                     |
| ------ | ---------------------------------------------------------------------------------------- |
| 首页   | 问候 + 产品契约 + 一句话「新目标」CTA；Needs you 仍置顶；机器列表降为次级 `Machines`     |
| 决策卡 | Recommended 作 note；Ignore →「你来定」并注明不是拒绝；可打 `A`/`B`/`1` 经 composer 作答 |
| 信息流 | 默认安静模式（只要 user/text/choice/permission/result/status）；可切完整转录             |
| 设置   | 通知种类 × 免打扰时段；浏览器 Notification（标签页后台）；自治三档说明                   |
| 纯逻辑 | `notify-prefs` / `choice-input` / `greeting` / `feedVisibleIn`，可测                     |

## 刻意未做（下一刀）

- **Web Push + 通知内答题**：已在后续刀落地（见 [full surface](./2026-11-11-noop-full-surface.md) / [judge-push](./2026-11-11-noop-judge-push-bridge.md)）；本篇只定了 Notification + prefs 形状。
- **Channel 主题房间 / 主会话替代 session**：刻意不做；Channels 仍是主题 Markdown。
- **记忆 / routines 可编辑页**：已在 full surface 落地。
- **巨型 NSH App 整仓**：继续 ranui builder。

## 被否决

| 方案                        | 否决理由                                                    |
| --------------------------- | ----------------------------------------------------------- |
| 用 bypassPermissions 换安静 | 已否决多次；安静来自打断预算与决策分层                      |
| 首页去掉机器列表            | 多机派活仍需要；降级为 details，不删除                      |
| 免打扰时区硬编码某城        | noop 踩过；prefs 留 `tz` 字段，默认空→UTC，后续可接系统时区 |
