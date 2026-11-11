# 2026-11-11 · main 合并后 CI 自动部署中继

Status: implemented

> 相关：[readback](../../../AGENTS.md)（部署后探活）、[可发布包](./2026-08-18-publishable-packages.md)。

## 做了什么

新增 [`.github/workflows/deploy.yml`](../../../.github/workflows/deploy.yml)：

- 触发：`push` 到 `main` / `master`，或 `workflow_dispatch`
- 步骤：`pnpm install` → `apps/relay-cf` 的 `pnpm run deploy`（vite + wrangler）
- 可选：若设了 Actions secret `AGENTS_KEY`，部署后 `wrangler secret put`
- 可选：若设了仓库变量 `AGENTS_READBACK_URL`，部署末尾跑一次 readback
- **没有** `CLOUDFLARE_API_TOKEN` 时整 job skip 且绿——fork 不会红

## 仓库里要配的

| 名                      | 类型                 | 用途                                     |
| ----------------------- | -------------------- | ---------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | Actions secret       | 必填才真正部署；Workers 编辑权限         |
| `CLOUDFLARE_ACCOUNT_ID` | Actions secret       | 可选；token 跨多账号时需要               |
| `AGENTS_KEY`            | Actions secret       | 可选；同步到 Worker（登录/CLI 用的那把） |
| `AGENTS_READBACK_URL`   | Actions **variable** | 可选；部署后探活                         |

## 刻意不做的

- **不用 `wrangler.local.jsonc`**：该文件 gitignore，CI 只部署提交里的 `wrangler.jsonc`（Worker 名 `agents` / workers.dev）。自定义域名仍走本机 `pnpm deploy`。
- **不在 PR 上部署**：只 main（或手动 workflow_dispatch）。
- **不取消进行中的 deploy**：concurrency 组 `deploy-relay` 且 `cancel-in-progress: false`。

## 被否决的方案

| 方案                                           | 否决理由                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 挂在 `ci.yml` 末尾 `needs: [gates, test, …]`   | 部署与门禁耦合；门禁超时会拖住发布，且 fork PR 的 `secrets` 行为更绕。独立 workflow + skip 更清晰 |
| 把 `wrangler.local.jsonc` 当 secret 整文件注入 | 个人域名/账号细节进 CI 工件面；与「MIT 通用配置 + local 覆盖」分家冲突                            |
| 缺 token 时 fail                               | 每个 fork 的 Actions 会红；与 readback「没 URL 就 skip」不一致                                    |
