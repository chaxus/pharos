# 2026-12-06 · nsh 六端客户端接入 Pharos 主控制面与原生 Bearer 会话鉴权

Status: implemented

> 相关：[2026-11-09 自治团队架构](../../proposed/architecture/2026-11-09-autonomous-team-from-noop.md)、[2026-11-06 nsh 多端提案](../../proposed/architecture/2026-11-06-nsh-mac-remote-agent.md)。

## 背景

仓库内已分别落地两套能力：主线 `apps/relay-cf` + `apps/cli` + `packages/fleet` 承载了完整的 Noop 风格自治团队（决策卡、Needs You 收件箱、分级自治、硬门禁、新目标派发），但客户端只有 `ranui` Web 控制台；支线 `apps/client-nsh` 基于 `longbridge/nsh` 具备六端构建能力（Web / iOS / Android / macOS / Windows / Linux），却只接了实验性的 `/vnext/ws` 单一会话原型。

为了让用户直接拿到覆盖全平台的多端产品，本阶段将 `apps/client-nsh` 升级为 Pharos 主控制面客户端，并打通原生端跨平台鉴权。

## 决策

1. **Relay 侧增加 `Authorization: Bearer <v1.session>` 鉴权路径**
   - `apps/relay-cf/src/auth.ts` 的 `currentUser()` 在校验 `Cookie` 之外，支持校验 `Authorization: Bearer` 携带的签发会话（复用同一套 HMAC / Ed25519 `readSession` / `readSharedSession`，**绝不接受裸 `AGENTS_KEY`**）。
   - `POST /api/login` 当请求体带 `{ token: true }` 时，在保留 `Set-Cookie`（兼容浏览器）的同时返回 `200` JSON `{ session }`（`cache-control: no-store`）；未带时保持原 `204 No Content`。
   - `/ws` 转发至 Hub 及 `/p/` 预览隧道转发至本机 dev server 时，均剥离 `Authorization` 头，防止会话凭据泄露。

2. **`apps/client-nsh` 升级为 Pharos 六端主控制面客户端**
   - 品牌与配置同步至 `Pharos`（`com.chaxus.pharos`，`schemes: ["pharos"]`）。
   - `lib/control.ts` 统一封装双路径 WebSocket：Web 目标继续走浏览器全局 `WebSocket`（自动携带 `HttpOnly` Cookie），iOS / Android / macOS / Windows / Linux 原生目标走 `nsh` 内置 `websocket.connect` 并显式携带 `Authorization: Bearer <v1.session>`。
   - 组件拆分：`NeedsYouPanel`（跨机聚合审批与决策卡，支持一键内联作答）、`NewGoalSheet`（显式选择 Agent Harness + 默认 Fleet Goal）、`SessionView`（实时事件流 + 审批/决策卡接管输入区）。
   - 保留 `lib/vnext.ts`、`lib/e2e.ts`、`lib/webrtc.ts` 及其单测，供后续合入远程桌面能力。

3. **升级至 `nsh 0.8.1`、补齐日常功能面板与六端发布流水线**
   - 根 `package.json` 增加 `nsh:check`、`nsh:test` 及 `nsh:package:*`（`web` / `macos` / `windows` / `linux` / `android` / `ios`）。
   - Phase 2：补齐 `dev.req` / `dev.res` 通道，新增 `FleetPanel`（在线读写设备 `~/.config/agents/fleet/` 下 `memory`/`policies`/`agents`/`channels`）、`UsageLogsPanel`（近 14 天真实 Token 用量统计与本机 Transcript 列表，支持可选 history consent token）、`SessionView` 快捷 Slash 命令条，以及 `lib/i18n.ts` 中英双语切换。
   - Phase 3：新增 `.github/workflows/release-clients.yml`，支持手动触发或 `v*` tag 自动构建并发布 Web / Linux / Android / macOS / iOS / Windows 全部六端产物。
   - Phase 4：生成 1024×1024 原生应用图标 `apps/client-nsh/assets/icon.png` 并接入全部六端打包；新增 `pharos://` 深链解析（`lib/deeplink.ts`）与 `UrlScheme` 监听；增加指数退避断线重连（1s→15s）；将既有 WebRTC E2E 远程屏幕整合为独立 `Screen` 面板；CI 工作流补齐 Android Release Keystore 与 Apple iOS 真机 `.ipa` 可选签名路径。
   - 架构收口：抽离 `apps/client-nsh/lib/app-store.ts`（`App.tsx` 降至 ~190 行）并增加 25s 主动 `ping/pong` 心跳探活；`lib/control-types.ts` 直接 re-export `packages/protocol/src/control.ts` 消除双份协议漂移；在 `turns.ts` 预计算密钥脱敏结果；设备端新增 `HarnessRegistry`（`apps/cli/src/harness-registry.ts`）统一管理 Claude / Cursor / ACP 宿主，同时落地 `spill` 大输出落盘与受限 `fs.list`/`fs.read` 工作区抽屉。双端策略明确为：`nsh` 统一承载原生 5 端与全功能 Web 控制台，原版 `ranui` Web（508 KB）保持轻量过渡。

## 被否决的方案

| 方案                                                             | 否决理由                                                                                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 在 WS URL query string 传 session token                          | URL query 会落入代理与访问日志，违背本仓库既有安全红线（`x-agents-key` / `x-agents-token` 均仅走 Header）。              |
| 允许原生端直接把裸 `AGENTS_KEY` 放进 `Authorization: Bearer`     | 混淆「客户端会话凭据」与「设备入网凭据」，违背 `auth.test.ts` 已锁定的身份隔离不变量。                                   |
| 把 `packages/fleet` 先整体重写到 Rust `apps/host-mac` 再接 `nsh` | 重写周期长且会丢失 Claude SDK、Linux 设备支持与已验证的 Fleet daemon 资产；让 `nsh` 先接主控制面可立即交付六端完整功能。 |

## Phase 5 · 内置轻量多账号（免外部 SSO）与六端账号/设备面板

- **内置子账号密钥（`phk_…`）**：在现有 `Directory` DO 上新增 `account_keys` 表与 Owner 专属接口（`GET/POST/DELETE /api/accounts`），明文密钥仅创建时返回一次、库内只存 SHA-256 哈希；支持直接用 `phk_…` 登录（`POST /api/login`）或连设备（`x-agents-key`），自动路由到独立 `u:acct:<uuid>` DO 分片，删除后旧密钥与已签发 `v1.session` 立即失效。
- **Web 同源免配置自动登录**：`apps/client-nsh/lib/relay-api.ts` 在线上 Web 默认取 `location.origin`，启动时静默探测 `GET /api/me?info=1` 自动复用 `HttpOnly` / SSO Cookie；`LoginPanel` 根据 `/api/config` 渲染 GitHub / Google 登录入口。
- **账号与设备面板（`AccessPanel.tsx`）**：提供当前身份展示、RFC 8628 设备配对审批（`agents login`）、已配对设备列表与吊销，以及 Owner 专属的子账号创建/复制/删除。
