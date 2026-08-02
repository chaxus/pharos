# CLAUDE.md — tether

## 是什么

> ⚠️ **定位正在重估中**（2026-08）。下面这句"远程终端"是被复盘推翻的旧定位，
> 保留是因为它准确描述了**当前代码**在做什么。新方向（多机 × 多项目 × 多 agent 的轻量状态看板）
> 还在两周验证期内，**验证通过前不改这里** —— 避免重蹈"文档比代码乐观"的覆辙（见 2026-08-01-oidc-rework §1）。
> 动手做任何新方向前，先读 [changelog/2026-08-01-positioning-and-competitive-review](changelog/2026-08-01-positioning-and-competitive-review.md)。

开源 (MIT) 远程终端：一个网页管理多台设备。网页 ↔ 中转 (relay) ↔ 多台设备 agent；设备主动出站注册 deviceId，中转按 deviceId/会话 sid 双向路由。agent 桥接到本地 ttyd（复用 ttyd+tmux，会话持久），不用 node-pty。加设备无需新域名。

## 布局

- `packages/protocol` — 三方线协议类型，**单一事实来源**（WebToRelay/RelayToWeb/AgentToRelay/RelayToAgent，pty.open/input/data/resize/close/exit）。改协议先改这里，中转 Rust 侧 serde 同步。
- `apps/relay-rs` — **中转，Rust**（tokio + axum，内存路由 + SQLite 持久归属，静态二进制）。多租户：per-device 令牌 + 按 `sub` 隔离路由 + 并发槽 + 设备自助 + admin 接口（`src/mt.rs`+`src/db.rs`+`src/oidc.rs`）。**中转 = 资源服务器**：只验外部 OIDC 签的 JWT（RS256 + JWKS 缓存），不签 token。必填 `TETHER_DB` + (`OIDC_ISSUER`&`OIDC_AUDIENCE` 或 `TETHER_DEV_USER`)；`ADMIN_SUBS`/`ADMIN_TOKEN`/`WEB_ORIGIN`/`BIND`/`MAX_*` 可选。测试在 `tests/`（自带 mock IdP，`cargo test`）。见 `apps/relay-rs/README.md`、`docs/multi-tenant-design.md`。
- `apps/agent` — 设备常驻 Node 守护进程，拨出连中转（带 `DEVICE_TOKEN`）+ 桥接本地 ttyd。
- `apps/web` — 网页 (xterm 终端 + 设备门户 + IndexedDB 日志 + 项目维度 + 设备令牌自助，套 ranui)。**跨域**：连 `VITE_RELAY_URL`，身份走 OIDC PKCE 登录（`lib/auth.ts`，用 id_token 当凭据）、WS 带 `?token=`、API 带 Bearer。本地开发三个 VITE_ 变量留空 → 走 vite 代理 + 中转的 `TETHER_DEV_USER` 免登录。
- `changelog/` — 决策与踩坑复盘记录。
- `docs/getting-started.md` — 上手指南（路线 A 自用 = Tailscale 内网 + `WEB_DIR` 让中转顺带托管网页；路线 B 公开 = 公网 + OIDC）。

## 工程约定

- pnpm monorepo（`packages/**`+`apps/**`）；中转是独立 Cargo 项目（pnpm 忽略，无 package.json）。
- TS strict + ESM；oxlint + prettier（单引号、分号、tabWidth 2、printWidth 120、trailingComma all）。
- 跨包用 `@tether/*`；Node 侧（NodeNext）相对导入带 `.ts` 后缀。
- 协议是 TS 单一事实来源；Rust serde 结构体镜像它，字段用 `rename_all_fields = "camelCase"`（注意：enum 上的 `rename_all` 只改变体名不改字段名，字段要用 `rename_all_fields`）。

## 安全红线

远程 shell 工具：仓库零密钥（`.env`/`*.local.*` gitignore），每设备独立可吊销令牌，网页侧叠身份门禁。见 SECURITY.md。
`TETHER_DEV_USER` 会**完全跳过验签**——只许本地开发用，生产设了等于没有鉴权。
注意 `VITE_` 前缀的变量会被打进前端 bundle，只放公开信息。

## 测试

- 中转：`cd apps/relay-rs && cargo test`（`tests/auth.rs` 鉴权矩阵、`tests/isolation.rs` 隔离 + 配额+admin）。测试自带 mock IdP 和 `tests/fixtures/` 里的测试专用 RSA 密钥（**故意提交**，不是任何环境的真实密钥）；用 `mt::Config` 显式构造、不碰进程环境变量，因此可并行。
- 改了鉴权/隔离逻辑**必须**跑一遍——这是这个项目最不能错的地方。
- 本地联调易残留后台进程：agent 是 `tsx ... src/index.ts`（argv 无 `agent/` 前缀），杀进程用 `pkill -f "tether/node_modules/.pnpm/tsx"`；中转用 `pkill -f tether-relay`；端口用 `lsof -tiTCP:8787 | xargs kill`。
