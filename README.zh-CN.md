# Pharos

[English](./README.md) · [架构深度复盘](https://chaxus.com/cn/notes/remote-coding-agent-architecture/)

**法罗斯灯塔——在你自己的机器上运行 Coding Agent，通过 Web、桌面或手机随时查看、指挥与审批。**

Pharos 将**出站实时 WebSocket 控制面**（Cloudflare Worker + Durable Object Hibernation）、**自治团队大脑**（`@alixex/agents-fleet`）与**六端同源客户端**（基于 `longbridge/nsh`，覆盖 Web、macOS、Windows、Linux、iOS、Android）融为一体。你可以随时驱动本机的 **Claude Code**、**Cursor Agent** 与任意 **ACP** 引擎，同时把代码、密钥、完整日志与本地权限真相牢牢留在本机。

```
   Web / macOS / Windows / Linux / iOS / Android  ──►  https://<你的域名或 workers.dev>
                                                       │  中转 = Cloudflare Worker + Durable Objects
                                                       │  (WS 扇出、按账号分片、历史回放、预览隧道)
                                                       ▼
   每台 Mac / Linux 机器                          ──►  每台机器只跑一个 CLI（纯出站 WSS——
                                                       无需公网 IP、无需入站端口、无需 VPN）
                                                       └─ HarnessRegistry：Claude SDK · cursor-agent · ACP
```

**设备端只装这一个 CLI 就是全部安装。** 不需要 `ttyd`、`tmux`、Tailscale 或 VPN。所有架构取舍与复盘记录在 [`notes/`](./notes/README.md)。

## 能做什么

|                               |                                                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **六端 ADE 客户端（`nsh`）**  | 一套代码覆盖 Web、macOS、Windows、Linux、iOS、Android——桌面端三栏 Inspector（Changes/Artifacts/Files）+ `Cmd+K` 命令面板，移动端抽屉     |
| **多引擎与 Worktree 闭环**    | 内置 Claude Agent SDK、原生 `cursor-agent`（绝不传 `--yolo`）与任意 ACP 引擎；Git Worktree 隔离及一键 Verify / 自修 / PR / Merge / Clean |
| **远程 = 本机权限**           | `canUseTool` 回调级中途审批直送手机；完全遵守 `~/.claude/settings.json`，绝不覆盖或绕过本机权限                                          |
| **决策卡与不可逆硬门禁**      | `merge` / `force-push` / `publish` 升级为带选项与推荐的决策卡；`gh repo delete` / `rm -rf /` 永久硬拒                                    |
| **流式体验与 Artifacts**      | 思考与工具流自动折叠展开、统一 Diff 与修改文件卡片、交互式 HTML/SVG Artifact 卡片、`/` 斜杠与 `@` 文件补全                               |
| **安全脱敏、Passkey 与 E2E**  | 前端密钥自动打码、零依赖 WebAuthn Passkeys（Face ID / Touch ID），以及可选的控制面 AES-256-GCM 端到端加密                                |
| **Fleet、定时任务与外部入口** | 可选本机团队工作台（`pharos fleet-init`）、routines、medic、5 段 cron 定时任务、`POST /api/intake` Webhook 与 24/7 Docker 无头 Worker    |
| **内置多账号与一键登录**      | 免外部 SSO 的子账号密钥（`phk_…`，SHA-256 存储）+ `pharos login` 配对 + `pharos open` 一次性魔术链接/二维码 + 可选 SSO                   |
| **日志、用量与逃生舱**        | 本机权威 transcript、按模型统计真实 Token、本机 dev server 预览代理、`herdr`/`tmux` 本地终端接管，以及按需远程截屏                       |

界面支持英文 / 简体中文，明暗主题跟随系统。

远程派发的任务就是这台机器上的一次普通本地会话。在 Claude 模式下，CLI 使用你的 `CLAUDE.md`、`~/.claude/settings.json`、权限规则、MCP server 和 slash commands 运行 Agent SDK，写入同一份 `~/.claude/projects` 日志。不因远程而额外收紧或放宽：本地会在终端问你的，远程把同一个问题送到你手机上。

## 怎么用

配好之后，你的机器会在后台保持在线；直接打开 Web 控制台（同源 Cookie 自动免登录）或原生桌面/移动 App 即可。

**看顶部的「需要你」收件箱。** 所有等你拍板的事（工具审批或业务决策卡）都聚合在最上方，可直接内联点选（推荐项高亮），也可点进完整会话。

**发起对话或新目标。** 选一台机器、选一个引擎（`Claude`、`Cursor` 或已配置的 ACP 引擎）、选项目目录并发送指令。勾选**团队目标**会按 dispatcher 提示词拆解执行，取消勾选则是普通对话。

**读得清爽，查得深入。** 思考与工具调用会折叠成一个执行过程块（运行中自动展开，完成后自动折叠并显示耗时与 Token/缓存统计）。本轮修改的文件自动汇总为底部的**交付物与已修改文件**卡片，支持内置统一 Diff 视图。打开右侧**文件**抽屉可浏览项目代码并一键插入 `@文件` 引用；输入 `/` 触发斜杠命令补全（`/usage`、`/model`、`/compact`…）。

**批准命令与回答决策。** 工具审批在 `canUseTool` 回调处暂停（30 分钟未答自动拒绝）。不可逆命令（`merge`、`force-push`、`publish`）自动升级为决策卡，批准后仅对本会话放开；毁灭性命令（`gh repo delete`、`rm -rf /|~`）永久硬拒。

**管理账号与设备。** 在侧边栏打开**账号与设备（Access & Devices）**，可批准 `agents login` 的 8 位配对码、吊销已配对设备（`agt_…`），Owner 还可以直接创建和删除隔离的内置子账号密钥（`phk_…`），无需部署外部 SSO。

**查看日志、用量与预览。** 随时导出本机完整 transcript（即使中转缓冲已裁剪），超过 4,000 字符的工具输出自动落盘至 `~/.config/agents/spill/` 防爆内存；按天/按模型统计真实 Token 用量，并可将本机 `localhost:<port>` 页面代理到浏览器查看。

## 装起来

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/chaxus/pharos/tree/main/apps/relay-cf)

前置要求：Node ≥ 23、pnpm、一个 Cloudflare 账号（免费版即可，见[花销](#花销)），以及至少一个本机引擎（[Claude Code](https://claude.com/claude-code)、`cursor-agent` 或 ACP 引擎）。如需在 Linux VPS 上跑合盖不断工的 24/7 无头节点，见 [`docker/worker/README.md`](./docker/worker/README.md)。

**推荐：一键安装**

```bash
git clone https://github.com/chaxus/pharos.git && cd pharos
./install.sh
# 或复用已有中转：AGENTS_URL=https://pharos.<子域>.workers.dev AGENTS_KEY=… ./install.sh
```

自动部署/复用 Worker、生成 `~/.config/agents/config.json` 与 `vapid.json`（Web Push 密钥写入 Worker secrets）、执行 `fleet-init`、链接 `agents` 到 `~/.local/bin`，并安装后台常驻服务（macOS `launchd` / Linux `systemd --user`）。

**手工分步**

**1. 部署中转**（一次性，约 2 分钟）

```bash
pnpm install
cd apps/relay-cf
npx wrangler login
pnpm run deploy                      # 得到 https://agents.<你的子域>.workers.dev
npx wrangler secret put AGENTS_KEY   # 访问密钥，建议 openssl rand -hex 16
```

想绑自定义域名：将 `wrangler.jsonc` 复制为 `wrangler.local.jsonc`（已 gitignore）并添加：

```jsonc
"routes": [{ "pattern": "pharos.example.com", "custom_domain": true }],
```

再执行 `pnpm run deploy` 即可。

**CI 自动部署（可选）。** 配置 Actions secret `CLOUDFLARE_API_TOKEN`（以及可选 `CLOUDFLARE_ACCOUNT_ID`、`AGENTS_KEY` 与变量 `AGENTS_READBACK_URL`）后，推送到 `main` 会自动部署 `wrangler.jsonc`。见 [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)。

**2. 接入每台设备**

```bash
npm i -g @alixex/agents-cli
agents           # 首次询问中转地址与密钥，保存至 ~/.config/agents/config.json
agents install   # 后台常驻服务：macOS launchd 或 Linux systemd --user
```

多账号模式下不想共享主密钥时，在设备上运行 `agents login` 并在客户端「账号与设备」面板批准 8 位配对码即可。源码目录直接启动：`pnpm --filter @alixex/agents-cli start`。

**3. 打开 Web 控制台或打包六端原生 App**

浏览器打开中转地址并输入一次 `AGENTS_KEY`（或 `phk_…` 子账号密钥）即可使用。基于 [`nsh`](https://github.com/longbridge/nsh) 打包桌面与移动端原生安装包：

```bash
pnpm nsh:package:web      # 静态 Web 产物
pnpm nsh:package:macos    # macOS .app
pnpm nsh:package:windows  # Windows 安装包
pnpm nsh:package:linux    # Linux AppImage
pnpm nsh:package:ios      # iOS 应用
pnpm nsh:package:android  # Android APK
```

推送 `v*` 标签会自动触发 [`.github/workflows/release-clients.yml`](./.github/workflows/release-clients.yml) 构建全部 6 个平台产物并发布到 GitHub Release。

更多细节见 [`apps/cli/README.md`](./apps/cli/README.md)、[`apps/relay-cf/README.md`](./apps/relay-cf/README.md) 与 [`apps/client-nsh/README.md`](./apps/client-nsh/README.md)。

## Fleet（可选）

控制面本身不依赖 Fleet 即可独立运行。Fleet 是运行在**本机**的可选团队大脑：记忆、策略、routines 巡检、medic 自修与分级自治。

```bash
agents fleet-init   # 从 templates/fleet 种子化 ~/.config/agents/fleet/（幂等）
agents status       # 查看当前自治级别
```

| 自治级别             | 行为变化                                                 |
| -------------------- | -------------------------------------------------------- |
| `onboarding`（默认） | 自生成工作等你批准；基础 housekeeping routine 可后台运行 |
| `assisted`           | 业务决策卡可按推荐项自动作答，减少打扰                   |
| `autonomous`         | 同上，且自生成 routine 可免批量审批直接派活              |

在 `~/.config/agents/fleet/config.json` 中显式设置 `"dispatch": { "harness": "claude" }`（或 `cursor`、`codex`…）后 routines 才会开新会话——绝不静默默认。

**永远不会完全自动化的边界：**

- **可批准硬门禁**（`merge`、`force-push`、`publish`…）仍需决策卡批准，且仅对**当前会话**放开。
- **永久禁止命令**（`gh repo delete`、`gh secret`、`rm -rf /|~`、`gates.extra`）任何卡片都无法解锁。
- **日常工具询问**仍遵循 `~/.claude/settings.json`，提高自治级别绝不会开启 `bypassPermissions`。

架构设计见 [`notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md`](./notes/implemented/architecture/2026-11-09-autonomous-team-from-noop.md)。

## 花销

**作者零运营成本，个人自托管完全落在 Cloudflare 免费额度内。** 每个人把 Worker 部署到自己的 Cloudflare 账号，CLI 跑在自己机器上，数据不经任何第三方服务器。

| 资源                | 免费额度 / 天      | 个人一天真实用量             |
| ------------------- | ------------------ | ---------------------------- |
| Worker 请求         | 100,000            | 几百次（开页 + WS 握手）     |
| Durable Object 请求 | 100,000            | 每条会话事件一次             |
| Durable Object 计算 | 13,000 GB-s        | Hibernation 没消息时自动休眠 |
| DO SQLite 存储      | 5 GB、10 万行写/天 | 每会话历史封顶 1,500 条      |

静态资源免费且不限量；`run_worker_first` 已排除静态 JS / CSS / 图标，不消耗 Worker 调用额度。

### 防爆破保护

免费版超过每日 10 万请求只会返回 Cloudflare Error 1027（停服而非扣费）。若希望在请求到达 Worker **之前**就挡住单来源爆破，绑定自定义域名（关闭 `workers_dev`）并安装 Cloudflare WAF 限流规则：

```bash
cd apps/relay-cf
CLOUDFLARE_API_TOKEN=... bin/protect.sh    # 需要 Zone / Rate Limiting Rules / Edit 权限
```

Worker 内部猜错密钥仅消耗一次按 IP 分片的 `Limiter` DO 往返，超限后直接返回 `429`。

## CLI 是给脚本用的接口

```bash
agents help              # 命令、配置、环境变量与退出码
agents status --json     # 机器可读快照（绝不打印密钥或 Token）
agents doctor --json     # 运行环境与连通性自检
agents fleet-init        # 从模板种子化 ~/.config/agents/fleet
agents login             # 通过 RFC 8628 配对码绑定设备（多账号）
agents install           # 安装后台服务（开机自启、崩溃拉起）
```

退出码：`0` 成功 · `1` 运行失败 · `2` 参数错误或缺配置。非交互环境请设置 `AGENTS_URL` 与 `AGENTS_KEY`（或 `AGENTS_TOKEN`）。

## 目录

| 部件           | 目录                | 说明                                                                                                |
| -------------- | ------------------- | --------------------------------------------------------------------------------------------------- |
| **中转**       | `apps/relay-cf`     | Cloudflare Worker + Durable Objects（`Hub` / `Directory` / `Limiter`）：WS 路由、分片隔离与预览     |
| **Web 控制台** | `apps/relay-cf/web` | `/` 零 JS 落地页与 `/app` Web 控制台（ranui + Vite）                                                |
| **六端客户端** | `apps/client-nsh`   | 基于 `longbridge/nsh` 的 Web / macOS / Windows / Linux / iOS / Android 同源客户端                   |
| **设备 CLI**   | `apps/cli`          | 出站 WSS、`HarnessRegistry`（Claude SDK / `cursor-agent` / ACP）、大输出落盘 — `@alixex/agents-cli` |
| **线协议**     | `packages/protocol` | 多端共享协议类型，单一事实来源 — `@alixex/agents-protocol`                                          |
| **Fleet 大脑** | `packages/fleet`    | 自治分级、决策卡、硬门禁、routines、judge — `@alixex/agents-fleet`                                  |
| **工作台模板** | `templates/fleet`   | `agents fleet-init` 的种子目录 → `~/.config/agents/fleet/`                                          |

开发约定、门禁与踩坑记录见 [AGENTS.md](./AGENTS.md)。

## 安全

- **签名会话，业务接口拒收裸密钥**：`AGENTS_KEY`（常量时间比对）或内置子账号密钥（`phk_…`，SHA-256 哈希存储）仅在 `POST /api/login` 换取 HMAC 签名的 `v1.session`（Web 走 `HttpOnly` Cookie，原生端走 `Authorization: Bearer`）。业务接口与 WebSocket 拒收裸密钥，转发给 DO 或 `/p/` 预览隧道前剥离鉴权头。
- **结构性多账号隔离**：每个子账号（`acct:<uuid>`）或可选外部 SSO 账号（`gh:<id>`）都路由到独立的 **Durable Object 分片**（`u:<userId>`）。设备查询（`log.read`、`fs.read`、`usage.stats`）严格点对点回传给请求方，并强制执行 `realpathSync` 根目录越界校验。
- **细粒度即时吊销**：已配对设备（`agt_…`）与内置子账号密钥（`phk_…`）均可单独吊销；删除子账号会立即使其密钥、已绑定设备与已签发会话失效，并清空对应 Hub DO。
- **纯出站连接**：设备永远不开入站端口、无需公网 IP。本地敏感文件（`.dev.vars`、`*.local.*`、`wrangler.local.jsonc`）全部 gitignore。
- **远程 = 本机权限**：严禁传入 `permissionMode`、`allowedTools`、空 `settingSources` 或 `--yolo`。威胁模型见 [SECURITY.md](./SECURITY.md)。

## 让这份部署被收录

`/` 默认带 `noindex`，fork 部署默认私有。如需开放搜索引擎收录，配置 Worker 变量：

```jsonc
"vars": { "PUBLIC_SITE_URL": "https://pharos.example.com" }
```

开启后将放开 `robots.txt`、输出 `/sitemap.xml` 并注入 canonical 链接。`/app` 控制台在任何部署下始终保持 `noindex`。

## 复盘记录

关键架构决策、事后复盘与被否决的方案均记录在 [`notes/`](./notes/README.md)。

## 许可证

[MIT](./LICENSE)
