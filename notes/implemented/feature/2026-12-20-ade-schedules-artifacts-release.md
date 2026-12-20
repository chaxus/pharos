# 2026-12-20 · v0.1.0 收口：三栏 ADE、定时任务、Artifacts 与首发版本

Status: implemented

> 相关：[2026-12-06 nsh 六端控制面](./2026-12-06-nsh-multiplatform-control-plane.md)、[2026-12-13 Worktree / Passkey / E2E / 终端接管](./2026-12-13-worktree-passkey-e2e-terminal-adoption.md)、[2026-11-09 自治团队架构](../architecture/2026-11-09-autonomous-team-from-noop.md)。

## 交付内容

在完成首个 `v0.1.0` 发布收口前，补齐了最后四项 ADE 体验与工程一致项：

1. **设备侧定时任务调度（Recurring Schedules）**：`apps/cli/src/scheduler.ts` 支持标准 5 段 cron 与固定间隔表达式，在设备本地持久化并按时触发会话；`packages/protocol/src/control.ts` 扩展 `schedule.*` 查询协议，`apps/client-nsh/components/SchedulesSection.tsx` 提供可视化增删改与即时启停。
2. **交互式 Artifacts WebView 与按需远程截屏**：`apps/client-nsh/lib/artifacts.ts` 与 `ArtifactCard.tsx` 解析并安全渲染 HTML/SVG 交付物卡片；`apps/cli/src/screen-capture.ts` + `RemoteCaptureSection.tsx` 提供按需单帧远程截屏，不常驻推流、不消耗 Durable Object 持续时长。
3. **三栏 ADE 指挥中心与 `Cmd+K` 命令面板**：`apps/client-nsh` 引入右侧 `InspectorDrawer`（Changes / Artifacts / Files 三标签 + 动态角标）、单卡片 composer、运行中 Stop 高亮、移动端 `Needs You` 快捷胶囊，以及 `CommandPalette`（`Cmd+K`）全局跳转。
4. **v0.1.0 发布收口**：
   - 将 `2026-11-09-autonomous-team-from-noop.md` 从 `notes/proposed/architecture/` 升格至 `notes/implemented/architecture/`；
   - 统一 `@alixex/agents-protocol`、`@alixex/agents-fleet`、`@alixex/agents-cli` 与 `apps/client-nsh/nsh.json` 版本为 `0.1.0`，清理残留的 `chaxus/agents` 元数据链接；
   - 明确 `apps/client-nsh` 为主客户端、`apps/relay-cf/web` 保留为静态落地页与兜底构建、`apps/host-mac` 保留为独立实验性 Rust 宿主原型。

## 被否决的方案

| 方案                                                         | 否决理由                                                                                                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **把定时任务放在 Cloudflare Cron Triggers 跑**               | 定时任务需要直接读写本机目录、遵守本机权限与本地 harness 配置；放设备侧既零额外中转配额消耗，也保持「设备配置即真相」。                              |
| **在 v0.1.0 前直接删除 `apps/relay-cf/web`**                 | `apps/relay-cf` 的 `vite build` 仍负责产出 `/` 静态落地页、`llms.txt`、`manifest.webmanifest` 与 `site.test.ts` 验证；删除会破坏现行构建与回归测试。 |
| **等待 `apps/host-mac` 完成全套 WebRTC 视频轨后再打 v0.1.0** | Node CLI + `client-nsh` + 按需截屏 + `herdr`/`tmux` 终端接管已覆盖核心日常与逃生舱需求，不应被实验性 Rust 视频流支线阻塞首个正式标签发布。           |
