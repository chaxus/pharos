# 2026-11-28 · 手机派活补齐：models 二级选择 · Push 审批动作 · 免时区 · harness 模板

Status: implemented

> 母决策：[自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。  
> 并列：history consent / judge SDK 见同日另篇（若已落地）。

## 做了什么

| 面           | 落地                                                                                   |
| ------------ | -------------------------------------------------------------------------------------- |
| models[]     | `Profile.models` → `AgentProfileSummary.models`；`task.new.model`；Claude 宿主二次选择 |
| Push 审批    | `sw.js` 对 `requestId` 出 Allow/Deny，POST `/api/push/answer`                          |
| Push 免打扰  | subscribe 带 prefs；`deliverPush` 按 kinds/quietHours/tz 过滤                          |
| 时区         | notify-prefs 默认系统时区；设置页可「使用系统时区」                                    |
| Harness 模板 | `dsh` + `gemini` 写入 `templates/harnesses.example.json`（capabilities 保守）          |

## 刻意未做

- Cursor IDE 作为 ACP harness（无官方 stdio 适配器）
- 改 prefs 后自动重订阅 Push（需再点一次 Enable Web Push）
- nsh 像素远程桌面

## 被否决

| 方案                      | 否决理由                         |
| ------------------------- | -------------------------------- |
| 手机代持模型密钥          | 远程=本机；wire 只带名字         |
| Push 免打扰只做 SW 侧丢弃 | 仍会叫醒手机；必须在 Worker 过滤 |
