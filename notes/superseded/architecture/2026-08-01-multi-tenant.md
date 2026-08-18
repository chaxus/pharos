# 2026-08-01 · 多租户（P0）

Status: superseded — VPS + SQLite 的多租户方案被 [多租户（CF 栈）](../../implemented/architecture/2026-08-03-multi-tenant-cf.md) 取代；限额与隔离的教训仍然有效。

> 从「自托管单实例」向「一个服务给多人用」演进。完整设计见 `docs/multi-tenant-design.md`。

## 决策脉络

- **为什么不用 Cloudflare Worker + DO + D1**：DO-per-user 的"隔离靠架构"很漂亮，但会把中转锁死在 CF、且我们已有 VPS。结论：**全放 VPS**——中转是 VPS 上一个进程，"数据库"是它旁边一个 SQLite 文件，隔离靠代码按 userId 作用域（单进程多租户的标准做法）。边际成本 ≈ $0（复用已付的 VPS + 免费 Access；账号行极小，40GB/月量级流量在 VPS 1–20TB 额度里是零头）。
- **身份**：不自建 OAuth。web 复用 **Cloudflare Access** 注入的 `Cf-Access-Authenticated-User-Email` 头（origin 仅隧道可达 → 头可信；JWKS 验签留作硬化项）；agent 用 **per-device 令牌**（无头进程做不了交互登录）。
- **限额**：白名单(DB，≤20) + 20 并发槽（引用计数，用完即放） + per-user 设备配额。防的是刷号和负载，不是磁盘。

## P0 落地（本次）

- `apps/relay-rs/src/db.rs`：SQLite 数据层（`rusqlite` bundled，无系统依赖）。`users`/`devices` 两表；令牌只存 SHA-256 哈希（高熵随机串，无需 argon2）；`getrandom` 出 deviceId/令牌。
- `apps/relay-rs/src/mt.rs`：多租户中转。web 身份门禁 + 白名单 + 并发槽；agent 令牌鉴权；**按 userId 隔离路由**（`device_list`/`pty.open` 均校验归属，`forward_to_agent` 校验 session 属本连接）；admin 接口（`X-Admin-Token`）维护白名单/设备、发一次性令牌、吊销即踢线。
- `main.rs`：`TETHER_DB` 存在 → 多租户；否则 **legacy 单租户不变**（term.example.com 照常）。

## 验证

- `cargo build --release` 通过（唯一 warning 是 legacy 旧字段）。
- 冒烟：白名单 cap 拦第 4 个（400）、admin 令牌校验（401）、一次性设备令牌发放、web 无身份 401、agent 假令牌 401；legacy 模式回归 OK。

## 踩坑 / 注意

- **axum 0.8 路径参数**是 `{email}`/`{id}`，不是 `:email`（0.7 起改的）。
- 内部标签枚举（`#[serde(tag="t")]`）的 **unit 变体会忽略多余字段** → `web.hello`/`agent.hello` 用 unit 变体，免掉未用字段的 dead_code warning；agent 身份改由令牌确定，hello 里的自报 deviceId/name 直接忽略。
- `rusqlite` bundled 会从源码编译 SQLite（需 cc）；换来静态二进制无系统 libsqlite 依赖，符合"塞进 VPS 即跑"。

## P1 落地（本次）

- **删 legacy 单租户**：多租户是单租户的超集（1 用户 + 1 设备），留两套是无谓重复。`main.rs` 只剩 `mt::run`，`TETHER_DB` 必填。中转启动加 `BIND`（生产可绑回环、只经反代暴露），`TETHER_DEV_USER` 会自动加白名单（solo/dev 免手动）。加 `/me`（返回身份+白名单态，供 web 门禁 UX——WS 握手拿不到 HTTP 状态码）。
- **agent** 改用 `DEVICE_TOKEN`（每设备独立可吊销）；自报 deviceId/name 仅兼容、被忽略。
- **同源拓扑**（关键决策）：网页与中转 `/ws`/`/me` 放**同一域名、同一个 Access 应用**后面，彻底解决"浏览器 WS 跨子域带不了 Access cookie"。开发靠 vite 代理 `/ws`/`/me` → 本地中转；网页不带令牌、无设置页。`relay.example.com` 独立子域**不再需要**（中转只经 vite/反代转发、绑回环不对外）。
- **web**：`RelayClient` 去掉令牌、连 `/ws`；启动查 `/me` 显示登录邮箱 + 非白名单门禁横幅。`config.ts` 默认同源。
- **dev.sh**：改多租户/同源——起 MT 中转(BIND=127.0.0.1) + 自动建设备取一次性令牌写进 agent `.env` + vite 代理。`dev-stop.sh` 连带清开发 SQLite。

## 验证（P1）

- `cargo build` 通过、无 warning；web `vite build` + `tsc --noEmit` 通过。
- **隔离端到端**（真实 WS 客户端、两个不同 CF 身份）8/8：admin 建设备发一次性令牌；`a@x.com` 看得到/连得上自己设备并收到输出；`b@x.com` 看不到、连 a 的设备被拒(error)、拿不到任何数据；`/me` 身份+白名单态正确。

## 踩坑 / 注意（P1）

- **vite build 不做类型检查**（esbuild 只转译）→ 改了签名要另跑 `tsc --noEmit` 才能抓类型错。
- `dist/` 是构建产物（gitignore），grep 源码时会误命中旧 bundle，看 `apps/web` **源码**为准。
- `TETHER_DEV_USER` 会让中转把**任何** web 连接当作该用户 → 只可本地/回环用；远程预览务必让整个域名在 Access 后面 + 中转绑回环。

## live 迁移（term.example.com，需你操作）

现在跑的旧二进制不受影响（删源码不停进程），下次重部署时：

1. 中转换新二进制，环境设 `TETHER_DB=/var/lib/agents/agents.db`、`ADMIN_TOKEN=<强随机>`、`BIND=127.0.0.1`。
2. `POST /admin/users {你的邮箱}`、`POST /admin/devices {邮箱,name}` → 拿设备令牌。
3. 该设备 agent 的 `.env`：`AUTH_TOKEN` 换成 `DEVICE_TOKEN=<上一步令牌>`。
4. 拓扑改同源：一个域名（如 `app.example.com`）经反代同时服务网页 + `/ws`/`/me` → 本地中转，整域放一个 Access 应用后面；停用 `relay.example.com` 独立暴露。

## 下一步（P2）

- 审计日志 + 一键批量吊销；DB 备份脚本；健康/监控。ToS/AUP/隐私政策草案。
- （长期 P3）终端 I/O 端到端加密（Tailscale 式控制/数据面分离）；自助注册(IdP)；计费。
