# 2026-12-20 · Worktree 自动验收闭环、外部 Intake 入口与无头 Docker Worker

Status: implemented

> 相关：[2026-12-13 Worktree / Passkey / E2E / 终端接管](./2026-12-13-worktree-passkey-e2e-terminal-adoption.md)、[2026-11-09 自治团队架构](../architecture/2026-11-09-autonomous-team-from-noop.md)。

## 交付内容

对照 2026 年头部 ADE 的三个核心分水岭（自动验收闭环、外部工单入口、合盖不断工），补齐以下能力：

1. **Worktree 自动验收与一键自修（`worktree.verify`）**：
   - `packages/protocol/src/control.ts` 新增 `worktree.verify` 设备请求/响应。
   - `apps/cli/src/worktree-verify.ts` 严格校验 `assertPharosWorktree` 边界后，自动探测仓库校验命令（`pnpm/yarn/bun/npm check|test|typecheck`、`cargo test`、`go test ./...`、`pytest`）或执行指定命令，带 120s 超时与尾部 6,000 字符截断。
   - `apps/client-nsh/components/WorktreeBar.tsx` 提供 **Verify** 按钮与红/绿验收横幅；验收失败时出现 **Fix with Agent** 一键把报错命令与日志回喂当前会话自修。
2. **认证外部任务入口（`POST /api/intake`）**：
   - `apps/relay-cf/src/intake.ts` 通过 `currentUser` 复用现有密钥/子账号鉴权（严格隔离到对应账号的 Hub DO），接收来自 GitHub Actions、Linear、Slack、Telegram 或任意 Webhook 的 JSON 负载，自动路由到指定或首个在线设备并派发 `task.new`（默认开启 `worktree: true` 与 `goal: true`，仍强制显式传 `harness`）。
3. **24/7 无头 Docker Worker 模板（`docker/worker/`）**：
   - 提供多阶段 Node 24 `Dockerfile`、`docker-compose.yml`（持久化 `~/.config/agents` 与 `~/.claude` 卷 + `pharos status --json` 健康检查）与 `README.md`，可在任意廉价 Linux VPS 跑永不休眠的出站 Worker，与本机 Mac 共享中转与 DO 租约队列。

## 被否决的方案

| 方案                                                          | 否决理由                                                                                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **在 Cloudflare Worker 里直接跑用户项目测试**                 | Worker 沙盒无 git/本地工具链与项目依赖，且不应把源码搬出设备；验收必须在设备侧隔离 Worktree 内执行。                         |
| **为 `/api/intake` 另造一套独立 Webhook Secret 表**           | 现有 `AGENTS_KEY` 与按账号隔离的 `phk_…` 子账号密钥已经通过 `currentUser()` 覆盖鉴权与租户路由；直接复用可避免第二套凭证面。 |
| **把无头 Worker 强绑定特定云厂商（如 Fly/Railway 专有配置）** | 标准 `Dockerfile` + `docker-compose.yml` 零厂商锁定，任意 Linux VPS / Homelab / 容器平台都能一条命令跑起。                   |
