# 多租户设计（VPS-only）

> agents 从「自托管单实例」升级到「一个服务给多人用」的设计与实施蓝图。
> 核心目标：**每个用户拥有自己的设备、互相绝不可见**；全部跑在一台小 VPS 上，边际成本 ≈ $0。

## 1. 为什么是 VPS-only

多租户逻辑上需要三样东西，但它们**都只是这台 VPS 上的东西**，不需要外部服务：

| 概念   | 落地                                                            | 说明                                 |
| ------ | --------------------------------------------------------------- | ------------------------------------ |
| 中转   | VPS 上的一个进程（现有 Rust 中转扩展）                          | 公网碰头点，NAT 后设备主动出站注册   |
| 数据库 | 中转旁边一个 **SQLite 文件**                                    | 存"谁是用户、哪台设备归谁、设备令牌" |
| 身份   | 复用 **Cloudflare Access**（web）+ **per-device 令牌**（agent） | 无需自建密码系统                     |

一台 VPS、一个中转进程、一个 `.db` 文件。Cloudflare 只在前面做 TLS/DDoS/Access，非必需但推荐。

**为什么终端计算不压 VPS**：终端真正的计算跑在**用户自己的机器**上（agent 桥接本地 ttyd），中转只转发文本字节。因此 20 并发用户 × 每人几个会话 ≈ 几十上百个廉价 WS 连接转文本，1 vCPU/1GB 的小 VPS 轻松扛。

## 2. 架构

```
用户浏览器 ──WSS(过 Access)──▶  VPS：中转进程（Rust）           ◀──WSS(per-device 令牌)── 各用户设备 agent
                                 ├─ 身份：读 CF Access 注入的邮箱 = userId
                                 ├─ 按 userId 隔离路由 + 归属校验
                                 ├─ 白名单(≤20) + 并发槽(20，用完即放)
                                 └─ SQLite（users / devices / token 哈希）
```

单租户与多租户的根本差别：

|          | 单租户（现状）                  | 多租户                               |
| -------- | ------------------------------- | ------------------------------------ |
| 鉴权     | web/agent 共用一个 `AUTH_TOKEN` | web 走身份、agent 走 per-device 令牌 |
| 设备归属 | 无（一个设备池）                | 每台设备归属一个 userId              |
| 路由     | 全局 `agents`/`sessions`        | 按 userId 作用域，跨用户不可见       |
| 状态     | 纯内存                          | 内存路由 + SQLite 持久归属           |

## 3. 身份与鉴权

### 3.1 web 侧：外部 IdP + 中转当资源服务器（跨域）

> 真实拓扑是**跨域**：网页（静态）与接口/WS（云 VPS）不同 host。身份走**外部 OIDC 身份服务（Dex）**，中转只当**资源服务器验 token**。详见 changelog/2026-08-01-auth-cross-origin（跨域鉴权）+ 2026-08-01-deployment-and-idp（IdP 选型/部署）。

- **登录**：网页用 Logto/**Dex** 之类 IdP 登录（Dex 转发给 GitHub/Google）→ IdP 签发 **JWT** → 浏览器存着。
- **传递**：连 WS 用 `?token=`（浏览器给 WebSocket 设不了 header）、调 API 用 `Authorization: Bearer`。
- **中转验签**：拉 IdP 的 **JWKS** 缓存，本地验 **RS256 + `iss` + `aud` + `exp`**；身份 = **`sub`**。**中转不签发、不存密码、不存白名单**（IdP 是门）。
- **管理员**：原计划用 token 的 `scope`，落地时改成**中转侧 `ADMIN_SUBS` 允许名单** —— 标准 OIDC 的 access token 里没有角色/scope 字段可靠可用，Dex 也不像 Logto 有 role。
- **可切换 issuer**：验证 config 驱动（`OIDC_ISSUER`/`OIDC_AUDIENCE`/`OIDC_JWKS_URL`）→ 换 IdP 只改配置、零重写。
- 中转加 **CORS** 放行 `WEB_ORIGIN`（用 Bearer 非 cookie，不需 allow_credentials）。
- **网页侧**：Authorization Code + PKCE（`apps/web/lib/auth.ts`），用 **id_token** 当调中转的凭据——
  它在规范里必然是 JWT 且 `aud` = client id，access_token 的格式则是厂商自定（见 changelog/2026-08-01-oidc-rework §3）。
- **本地开发**：`TETHER_DEV_USER` 免登录（仅回环）。
- **注**：2026-08-01-auth-cross-origin 一度做的"中转自签 HS256 + 管理员密码登录"**已被本方案取代并从代码里删除**（changelog/2026-08-01-oidc-rework）。

### 3.2 agent 侧：per-device 令牌

- agent 是无头进程，做不了交互式 Access 登录 → 走**独立入口**（不经 Access），用 **per-device 令牌**鉴权。
- 令牌在"添加设备"时生成一次、明文只显示一次；DB 只存 **SHA-256 哈希**（令牌是高熵随机串，SHA-256 足够，无需 argon2）。
- agent 连接时带令牌 → 中转哈希后查 `devices` 表 → 得到 `(userId, deviceId, name)`。
- **可吊销**：删除设备行即令牌失效（一键吊销 kill switch 的基础）。

## 4. 隔离（多租户的核心）

**靠代码按 userId 作用域**（VPS 上单进程多租户的标准做法，非 CF DO 那种"靠架构"）：

- `devices` 列表：web(userId=A) **只返回** `device.user_email == A` 的在线设备。
- `pty.open{deviceId}`：路由前**校验** `设备归属 == 当前 userId`，不符即拒（默认拒绝）。
- 所有 pty.* 转发都经 `sessions`，而 session 绑定了发起它的 web 连接 → 天然不跨用户。

> 无共享算力：终端跑在用户自己机器上，中转不托管任何用户计算 → 隔离 = "中转永不跨用户路由" + "只转发不落盘终端内容"。不需要容器/VM 隔离。

## 5. 限额策略

三层，防的是**刷号和负载**，不是磁盘（账号行极小：10 万用户才 ~20MB，SQLite 吃百万行不费力）：

### 5.1 用户配额（DB，持久）

- **白名单表已删除** —— 谁能进由 IdP 决定（在 IdP 里 provision 用户 = 邀请制）。
- `users` 表变成"见过谁"的记录：首次登录 TOFU 建档，只在建档时校验 `count < MAX_USERS`（默认 20）。
- 满了之后**新**用户拿到 403，已建档的用户不受影响。

### 5.2 并发槽 = 20（运行时，用完即放）

- 内存里一个"活跃用户"槽池，容量 20。
- 一个白名单用户建立**首个** web 连接时占一个槽；其**最后一个**连接断开时**立即释放**（同一用户多标签页共享一个槽，按连接数引用计数）。
- 槽满时第 21 个用户 → `服务繁忙，稍后再试`。
- 这把小 VPS 的并发负载封顶在 20，槽位循环利用。

### 5.3 per-user 设备配额

- 单个账号最多 N 台设备（默认先给个宽松值，如 20）、最多 M 个并发会话。
- 比"全局账号数"精准：防止单用户撑爆 VPS。

## 6. 安全与运维（分层，按规模逐层加）

**战略一 — 用架构让"你被攻破"不致命**：终极目标是终端 I/O **端到端加密**（学 Tailscale：中转只转密文，中转被攻破 ≠ 别人终端被看）。这是把大半安全/合规责任提前卸掉的关键升级，列为长期第一优先级。

**战略二 — 能外包的责任全外包**：身份→Access/IdP、TLS/DDoS→Cloudflare、密钥→KMS、支付→Stripe。自己持有越少，责任越少。

| 阶段                         | 要背的责任                                                                                                                                        |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 自己/几个信任的人            | 几乎为零（本就是"你自己的设备"+Access 门禁）                                                                                                      |
| 小多租户（Beta，本设计目标） | 严格租户隔离 · 令牌哈希可吊销 + Access 登录 · 审计日志 + 一键批量吊销 · ToS/AUP + 隐私政策 · 基础监控 + DB 备份 · **邀请制(白名单≤20)限爆炸半径** |
| 真产品（上量）               | E2E 加密（控制/数据面分离）· 全量审计+会话录制 · SOC2/渗透/bug bounty/IR 预案/on-call · 专门滥用处理                                              |

清单要点：短时/可吊销凭证、默认拒绝 + RBAC、审计（谁何时连哪台）、密钥不明文、最小攻击面、`security.txt` + 负责任披露、上量前渗透测试、IR 一键批量吊销/掐会话、ToS/AUP/隐私政策、DB 备份、监控告警。

## 7. 数据模型

归属键是 OIDC 的 `sub`，不是 email —— OIDC 规范不保证 access token 里有 email，且 email 可变、`sub` 不变。

```sql
CREATE TABLE users (
  sub         TEXT PRIMARY KEY,        -- OIDC subject（IdP 的稳定用户 id）
  label       TEXT NOT NULL DEFAULT '',-- 展示名（email/用户名），仅 UI 用
  created_at  INTEGER NOT NULL
);
CREATE TABLE devices (
  id          TEXT PRIMARY KEY,        -- deviceId
  user_sub    TEXT NOT NULL,
  name        TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,    -- SHA-256(明文令牌)
  created_at  INTEGER NOT NULL
);
```

## 8. 接口

**身份（Bearer / WS `?token=`）**

| 方法 | 路径  | 作用                                                                             |
| ---- | ----- | -------------------------------------------------------------------------------- |
| GET  | `/me` | 返回 `{sub, label, admin, maxConcurrent, maxDevices}`，供门禁 UX；顺带 TOFU 建档 |

**设备自助（登录用户管自己的）**

| 方法   | 路径                | 作用                                       |
| ------ | ------------------- | ------------------------------------------ |
| GET    | `/devices`          | 列我的设备（含离线）                       |
| POST   | `/devices` `{name}` | 建我的设备（**返回一次性明文令牌**）       |
| DELETE | `/devices/{id}`     | 吊销我的设备（只能删自己的，删别人的 404） |

**admin（`sub` 在 `ADMIN_SUBS` 内，或 `ADMIN_TOKEN` break-glass）**

| 方法     | 路径                  | 作用                         |
| -------- | --------------------- | ---------------------------- |
| GET      | `/admin/users`        | 列全部用户                   |
| DELETE   | `/admin/users/{sub}`  | 删用户（连带作废其设备令牌） |
| GET/POST | `/admin/devices`      | 列某人的设备 / 代建设备      |
| DELETE   | `/admin/devices/{id}` | 吊销任意设备（在线即踢线）   |

## 9. 部署拓扑：跨域（真实情况）

网页 `term.example.com`（静态），接口+WS 在 **AWS**（另一 host）→ **跨域**。身份走 JWT（见 §3.1），中转加 **CORS** 放行 `WEB_ORIGIN`。开发用 vite 代理 + `TETHER_DEV_USER` 免登录（仅回环）。

## 10. 运行配置（环境变量）

中转**只有多租户一种实现**（legacy 单租户已删——多租户 1 用户+1 设备即等价）。
完整表见 `apps/relay-rs/README.md`：`TETHER_DB` 必填，且 `OIDC_ISSUER`+`OIDC_AUDIENCE`（生产）
与 `TETHER_DEV_USER`（开发）**至少有一组**，否则进程直接退出；
`OIDC_JWKS_URL`/`ADMIN_SUBS`/`ADMIN_TOKEN`/`WEB_ORIGIN`/`BIND`/`PORT`/`MAX_*` 可选。

## 11. 实施进度

- **P0 ✅**：SQLite 数据层、白名单(≤20)、per-device 令牌鉴权、按 userId 隔离路由、20 并发槽（用完即放）、admin 接口。
- **P1 ✅**：删 legacy；agent 用 `DEVICE_TOKEN`；`/me` 门禁；web 去令牌/登录态显示；dev.sh 改 MT。
- **P2a ⚠️ 已作废**：曾做的"中转自签 HS256 + 管理员密码登录"被 2026-08-01-deployment-and-idp 的 IdP 选型取代，代码已删（changelog/2026-08-01-oidc-rework）。
- **P2b ✅**：外部 OIDC 验签（RS256+JWKS）、归属键 `sub`、`ADMIN_SUBS` 门禁、设备自助端点；
  网页 PKCE 登录 + 设备令牌自助。**回归测试 23 项进仓库**（`cargo test`，自带 mock IdP）。
- **P2c**：管理员控制台页面（接口已就绪）；审计日志 + 一键批量吊销；DB 备份；监控。ToS/AUP/隐私政策。
- **P3（长期）**：终端 I/O 端到端加密（Tailscale 式控制/数据面分离）；自助注册；计费。

## 12. live 迁移

换新二进制并设 `TETHER_DB`/`OIDC_ISSUER`/`OIDC_AUDIENCE`/`WEB_ORIGIN`/`ADMIN_SUBS`/`BIND=127.0.0.1`
（**别设 `TETHER_DEV_USER`**）→ 登录网页 → 在「我的设备」自助建令牌 → 填进该设备 agent 的 `.env`。
⚠️ 旧库的 schema（`users.email`/`devices.user_email`）与新版**不兼容**，旧 dev 库直接删掉重建。
