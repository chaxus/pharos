# @tether/relay-rs — 中转（Rust）

tether 的公网碰头点。网页(web)和设备(agent)都连到它；它按 `deviceId` 找设备、按会话 `sid` 双向转发终端 I/O。**只转发、不存储终端内容。**

- tokio + axum，内存态路由 + SQLite 持久归属，单进程。无 GC → 稳定微秒级转发延迟。
- release 是 ~4.3MB 静态二进制（大头是 rustls + reqwest，用来拉 IdP 的 JWKS），扔任意 Linux 主机即可跑。

## 身份模型

中转是**资源服务器**：只**验** token，不签 token。

```
浏览器 ──登录──▶ 外部 IdP（Dex/Logto/任意标准 OIDC）──签 JWT──┐
   │                                                        ▼
   └─ WS ?token= / API Bearer ──▶ 中转 ──本地 RS256 验签（JWKS 缓存）
                                    ▲
   设备 agent ──DEVICE_TOKEN────────┘
```

- 归属键 = token 的 **`sub`**（IdP 的稳定用户 id）。`email` 只当展示名，不做判断。
- **JWKS 启动时拉一次缓存住**，之后每个请求都是本地验签 → 终端热路径不碰 IdP。
  只有遇到未知 `kid`（IdP 轮换了密钥）才回源刷新，且有 60s 冷却。
- **谁能进由 IdP 决定**（在 IdP 里 provision 用户）；中转不维护白名单，首次登录 TOFU 建档，只受 `MAX_USERS` 配额约束。
- 管理员 = `ADMIN_SUBS` 名单（标准 OIDC 的 access token 里没有角色字段，所以门禁放中转侧）。

## 构建

```bash
cd apps/relay-rs
cargo build --release        # 产物：target/release/tether-relay
cargo test                   # 鉴权 / 隔离 / 配额回归（23 项，自带 mock IdP）
```

部署到别的架构（如 x86_64 Linux VPS）用交叉编译：

```bash
rustup target add x86_64-unknown-linux-musl
cargo build --release --target x86_64-unknown-linux-musl
```

> rusqlite 用 `bundled` 特性，交叉编译需要目标平台的 C 工具链。

## 环境变量

| 变量                   | 必填           | 默认             | 说明                                                                                                       |
| ---------------------- | -------------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `TETHER_DB`            | ✅             | —                | SQLite 文件路径（首次自动建表）                                                                            |
| `OIDC_ISSUER`          | 生产 ✅        | —                | IdP 的 issuer，如 `https://auth.example.com`                                                               |
| `OIDC_AUDIENCE`        | 设了 issuer ✅ | —                | 本应用的 client id；防别家应用的 token 混进来                                                              |
| `OIDC_JWKS_URL`        |                | 自动发现         | 不设则读 `{issuer}/.well-known/openid-configuration`                                                       |
| `ADMIN_SUBS`           |                | 空               | 管理员 `sub` 允许名单，逗号分隔                                                                            |
| `ADMIN_TOKEN`          |                | 空               | break-glass：`X-Admin-Token` 头直接过 admin 门禁                                                           |
| `TETHER_DEV_USER`      |                | —                | ⚠️ **仅本地开发**：设了就跳过验签，把所有请求当成这个 sub                                                  |
| `WEB_ORIGIN`           |                | 任意源           | CORS 放行的网页源，如 `https://term.example.com`                                                           |
| `WEB_DIR`              |                | 不托管           | 网页静态目录（`apps/web/dist`）。设了就由中转顺带托管 → 一个二进制搞定全部，无需另部署前端、也没有跨域问题 |
| `PORT` / `BIND`        |                | 8787 / `0.0.0.0` | 反代后建议 `BIND=127.0.0.1`                                                                                |
| `MAX_USERS`            |                | 20               | 服务总用户数上限                                                                                           |
| `MAX_CONCURRENT`       |                | 20               | 同时在线用户数（同一用户多标签页共享一槽）                                                                 |
| `MAX_DEVICES_PER_USER` |                | 20               | 每人设备数上限                                                                                             |

必须设 `OIDC_ISSUER`（生产）**或** `TETHER_DEV_USER`（开发），否则进程直接退出——没人能通过身份校验，起来也没意义。

```bash
TETHER_DB=/var/lib/tether/tether.db \
OIDC_ISSUER=https://auth.example.com \
OIDC_AUDIENCE=tether-web \
WEB_ORIGIN=https://term.example.com \
ADMIN_SUBS=<你的 sub> \
BIND=127.0.0.1 PORT=8787 ./target/release/tether-relay
```

## 端点

| 路径                         | 鉴权                       | 说明                                         |
| ---------------------------- | -------------------------- | -------------------------------------------- |
| `GET /health`                | 无                         | 健康检查，返回 `ok`                          |
| `GET /me`                    | Bearer                     | 我是谁 / 是不是管理员 / 配额；顺带 TOFU 建档 |
| `GET /ws?role=web&token=…`   | JWT（查询串）              | 浏览器接入                                   |
| `GET /ws?role=agent&token=…` | DEVICE_TOKEN               | 设备 agent 接入                              |
| `GET /devices`               | Bearer                     | 列出我的设备（含离线）                       |
| `POST /devices`              | Bearer                     | 建一枚我的设备令牌（**明文只返回这一次**）   |
| `DELETE /devices/{id}`       | Bearer                     | 吊销我的设备（只能删自己的）                 |
| `GET /admin/users`           | ADMIN_SUBS / X-Admin-Token | 列全部用户                                   |
| `DELETE /admin/users/{sub}`  | 同上                       | 删用户 + 连带作废其设备令牌                  |
| `GET /admin/devices?sub=…`   | 同上                       | 列某人的设备                                 |
| `POST /admin/devices`        | 同上                       | 代建设备令牌（body: `{sub, name}`）          |
| `DELETE /admin/devices/{id}` | 同上                       | 吊销任意设备                                 |

身份不过 → 401；配额满 → 403；并发槽满 → 503；`role` 非 web/agent → 400。

浏览器给 WebSocket **设不了自定义 header**，所以 WS 的 JWT 只能走 `?token=`；HTTP API 才用 `Authorization: Bearer`。

## 路由逻辑

- `agent` 用 `DEVICE_TOKEN` 连上即完成注册（归属/名字由令牌查库确定，自报字段忽略）；同 `deviceId` 的旧连接被顶替。
- `web` 发 `web.hello` 拿**自己名下**的设备列表；发 `pty.open{deviceId,sid,cols,rows}` 开会话——归属不符直接拒。
- 之后按 `sid` 双向转发 `pty.input/data/resize/close/exit`；**只转发本连接自己开的 session**（防跨连接注入）。
- 任一侧断开自动清理其会话并通知对端；令牌被吊销时在线连接立刻被踢。

消息格式见 [`packages/protocol`](../../packages/protocol)（TS 单一事实来源）；本实现的 serde 结构体镜像它。

## 部署（systemd + 反代）

中转要 TLS(wss)。前面放 Caddy（自动 TLS）或 Cloudflare 橙云子域，本体只监听回环。

```ini
# /etc/systemd/system/tether-relay.service（路径按需替换）
[Unit]
Description=tether relay
After=network.target

[Service]
Environment=TETHER_DB=/var/lib/tether/tether.db
Environment=OIDC_ISSUER=https://auth.example.com
Environment=OIDC_AUDIENCE=tether-web
Environment=WEB_ORIGIN=https://term.example.com
Environment=ADMIN_SUBS=<你的 sub>
Environment=BIND=127.0.0.1
Environment=PORT=8787
ExecStart=/opt/tether/tether-relay
Restart=always
RestartSec=2
User=tether

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now tether-relay
```

> ⚠️ 生产环境**绝不要**设 `TETHER_DEV_USER` —— 它会让任何人以那个身份直接进来。见根目录 [SECURITY.md](../../SECURITY.md)。
