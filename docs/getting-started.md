# 上手指南（上一代实现）

> ⚠️ **这篇讲的是上一代栈**(Rust 中转 + ttyd 终端 + Tailscale/OIDC)，已不再是推荐路径。
> 当前栈是 CF Worker + 单 CLI，上手只有两步，见 **[根 README](../README.md#快速开始)**。
> 本篇保留是因为 `apps/relay-rs` / `apps/agent` / `apps/web` 仍在仓库里。
> 转向原因见 [changelog/2026-08-02-pivot-to-cloudflare](../changelog/2026-08-02-pivot-to-cloudflare.md)。

从零到「手机上打开自己电脑的终端」。**先选路线**，两条路线的工作量差一个数量级。

|          | 路线 A · 自用                  | 路线 B · 公开给别人用   |
| -------- | ------------------------------ | ----------------------- |
| 适合     | 自己的几台机器                 | 要给不认识的人用        |
| 网络     | **Tailscale 内网**，不需要公网 | 公网 VPS + 域名 + TLS   |
| 身份     | Tailscale 就是门               | 外部 OIDC（Dex/Logto）  |
| 要准备   | 一个 Tailscale 账号            | 域名 + VPS + IdP + 反代 |
| 上手时间 | **~20 分钟**                   | 半天起步                |

> 绝大多数人要的是 **A**（下面第一节）。B 在[后半篇](#路线-b公开给别人用)。
> 为什么这么分，见 [changelog/2026-08-01-positioning-and-competitive-review](../changelog/2026-08-01-positioning-and-competitive-review.md)。

---

# 路线 A：自用（推荐）

## 0. 心智模型

```
手机/电脑浏览器 ──Tailscale 内网──▶ 中转（跑在你某一台机器上，顺带托管网页）
                                      ▲
                       每台设备的 agent ┘（主动出站，不需要开端口）
                              │
                        本地 ttyd + tmux
```

- **中转**随便挑一台常开的机器跑（比如某台 mac mini），不需要公网 IP。
- **每台**你想远程访问的机器上跑一个 agent + ttyd。跑中转那台也可以同时跑 agent。
- 浏览器只连中转。**加设备不需要新域名、不需要开防火墙。**

## 1. 前置

```bash
# 每台设备都要
brew install ttyd tmux

# 中转所在机器还要
brew install rust node pnpm     # 或用你已有的
```

所有设备 + 你的手机装 [Tailscale](https://tailscale.com/download)，登同一个账号。
免费档 100 台设备，够用。

## 2. 编译中转 + 构建网页（在中转那台机器上做一次）

```bash
git clone https://github.com/chaxus/tether.git && cd tether
pnpm install
pnpm build:web                                  # 产出 apps/web/dist
cd apps/relay-rs && cargo build --release       # 产出 target/release/tether-relay
cd ..
```

> `apps/web/.env` 三个变量**全部留空**——路线 A 不用 OIDC。

## 3. 起中转

```bash
tailscale ip -4          # 记下这台机器的 tailnet IP，形如 100.x.y.z

TETHER_DB=~/.tether/tether.db \
TETHER_DEV_USER=me \
WEB_DIR=$(pwd)/apps/web/dist \
BIND=100.x.y.z \
PORT=8787 \
./apps/relay-rs/target/release/tether-relay
```

`WEB_DIR` 让中转**顺带把网页托管了**——所以不需要 Vercel、不需要 Cloudflare Pages、
不需要另外跑一个 vite。一个二进制搞定全部。

### ⚠️ 这里有一条必须看懂的安全前提

`TETHER_DEV_USER` 会**完全跳过身份验签**——所有请求都被当成这一个用户。
路线 A 之所以能这么用，是因为**网络层就是那道门**：中转只监听 tailnet 地址，
公网根本连不到，而能进 tailnet 的只有你自己认证过的设备。

**所以 `BIND` 必须绑 tailnet IP 或 `127.0.0.1`。**
绝不能 `BIND=0.0.0.0`——那台机器只要有公网 IP，就等于把一个免密的 root shell 挂到了互联网上。

（想要真正的多用户身份，走路线 B 的 OIDC。）

## 4. 手机上打开

浏览器访问 `http://100.x.y.z:8787` —— 就是上面那个 tailnet IP。

看到「我的设备」页面即成功。

## 5. 加一台设备

**在网页上**：「我的设备 → 新设备名 → 生成设备令牌」，复制那串令牌（**只显示这一次**）。

**在目标机器上**：

```bash
# 起本地终端服务（只绑回环，外部不可达）
ttyd -p 7681 -i lo0 -W -a -c <用户名>:<强随机密码> /绝对路径/tether/scripts/tether-tmux.sh

# 配 agent
cd tether && cp apps/agent/.env.example apps/agent/.env
# 编辑 .env：
#   RELAY_URL=ws://100.x.y.z:8787     ← 中转的 tailnet 地址
#   DEVICE_TOKEN=<刚复制的令牌>
#   TTYD_CRED=<用户名>:<强随机密码>    ← 和上面 ttyd 的一致
pnpm --filter @tether/agent start
```

刷新网页，这台设备就「在线」了。点「打开终端」。

> 每台设备重复这一步，各自用**不同**的令牌（可单独吊销）。

## 6. 项目（工作区）

设备卡片上「＋ 项目」，填项目名 + 绝对路径。之后点「打开」就进入该项目专属的
tmux 会话，且工作目录已经在那儿。每个项目一个常驻会话，切过去就是上次的现场。

> ⚠️ 当前项目列表存在**浏览器 localStorage**，换个浏览器要重新添加，而且会开出一个新会话。
> 这是已知限制，见 [changelog/2026-08-01-positioning-and-competitive-review](../changelog/2026-08-01-positioning-and-competitive-review.md)。

## 7. 开机自启

**macOS** —— 给中转和 agent 各写一个 LaunchAgent（`~/Library/LaunchAgents/`）：

```xml
<!-- com.tether.relay.plist；agent 同理，换 ProgramArguments -->
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>com.tether.relay</string>
  <key>ProgramArguments</key>
  <array><string>/绝对路径/tether/apps/relay-rs/target/release/tether-relay</string></array>
  <key>EnvironmentVariables</key><dict>
    <key>TETHER_DB</key><string>/Users/你/.tether/tether.db</string>
    <key>TETHER_DEV_USER</key><string>me</string>
    <key>WEB_DIR</key><string>/绝对路径/tether/apps/web/dist</string>
    <key>BIND</key><string>100.x.y.z</string>
  </dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
</dict></plist>
```

```bash
launchctl load ~/Library/LaunchAgents/com.tether.relay.plist
```

含密码的 plist 记得 `chmod 600`。

**Linux** 用 systemd，见 [apps/relay-rs/README.md](../apps/relay-rs/README.md)。

---

## 本地开发（改代码时）

一条命令起全栈，不需要 Tailscale、不需要 IdP：

```bash
pnpm dev        # ttyd + 中转 + agent + vite，然后开 http://localhost:5173
pnpm dev:stop   # 停
```

## 常见问题

**终端一片空白 / 排版错乱**
先确认 ttyd 起来了（`curl localhost:7681`）。ttyd 启动到真正 listen 有几秒延迟。
（历史上有个 resize 竞态会导致首屏错乱，已修复，见 [changelog/2026-08-01-lessons](../changelog/2026-08-01-lessons.md)。）

**设备一直显示离线**
看 agent 日志有没有「已连接中转」。`RELAY_URL` 要用 `ws://`（不是 `http://`），
且中转的 `BIND` 得是 agent 连得上的地址——绑了 `127.0.0.1` 的话，别的机器连不上。

**残留进程**

```bash
pkill -f "tether/node_modules/.pnpm/tsx"   # agent（argv 里没有 agent/ 前缀，按 tsx 路径杀）
pkill -f tether-relay                      # 中转
lsof -tiTCP:8787 | xargs kill              # 端口
```

**想在手机上看前端 dev server 的页面**
装了 Tailscale 就直接 `http://100.x.y.z:5173`，不用隧道。
要开到公网才用 [Cloudflare Tunnel](./remote-access-cloudflare.md)。

## 安全须知

这是**远程 shell**——连上就等于在你机器上开了个终端，权限 = 跑 agent 的那个用户。

- **别用有 sudo 权限的账户跑 agent**
- ttyd 只绑 `127.0.0.1`（`-i lo0`），再加 basic-auth 兜底
- 每台设备一个独立令牌，网页上点「吊销」即时失效并踢掉在线连接
- 完整威胁模型见 [SECURITY.md](../SECURITY.md)

---

# 路线 B：公开给别人用

> ⚠️ **先读这段再动手。**
>
> 1. **代码已就绪，但从没和真实 IdP 对接过。** 中转的 OIDC 验签有 23 项测试，
>    但测的是仓库自带的 **mock IdP**。跟真的 Dex 第一次联调，大概率要来回调几次
>    （redirect URI 严格匹配、`aud` 的具体形态、issuer 尾斜杠……）。**预留调试时间。**
> 2. **你要为别人的远程 shell 负责。** 给不认识的人开号 = 你成了"远程 shell 服务商"，
>    要准备滥用处理、备份、监控。给家人/同事开号则轻得多。这个分界见
>    [changelog/2026-08-01-positioning-and-competitive-review §2](../changelog/2026-08-01-positioning-and-competitive-review.md)。
>
> 只是想自己多台机器用？**回去用路线 A**，别走这条。

## 0. 架构

```
Cloudflare（橙云代理，藏源站 IP + 免费 DDoS 防护）
   ├─ auth.example.com ──▶ Caddy ──▶ Dex     (127.0.0.1:5556)   签发 JWT + 暴露 JWKS
   └─ term.example.com ──▶ Caddy ──▶ 中转    (127.0.0.1:8787)   网页 + API + WS
                                       ▲
                     各设备 agent ──────┘  DEVICE_TOKEN，主动出站
```

**关键简化**：中转带 `WEB_DIR` 把网页一起托管了，所以网页和 API **同源**——
不用单独部署前端（CF Pages / Vercel 都不需要），也**不用配 CORS**。

> 早期设计是"网页托管在别处 + 跨域 + CORS"（changelog/2026-08-01-auth-cross-origin），`WEB_DIR` 之后那套不必要了。

## 1. 前置

- 一台公网 VPS（1GB 内存够：Dex ~25MB + 中转 ~20MB + Caddy ~30MB + 系统 ~150MB）
- 一个域名，两条 A 记录 `auth` / `term` 指向 VPS
- **先用灰云（DNS only）**，等 Caddy 把证书签下来再切橙云
- 建 1GB swap（1GB 内存机器保险），**记得写进 `/etc/fstab`**，否则重启就丢

## 2. GitHub OAuth App（Dex 的上游身份源）

GitHub → Settings → Developer settings → OAuth Apps → New：

- Homepage URL：`https://auth.example.com`
- **Authorization callback URL：`https://auth.example.com/callback`** ← 是 Dex 的地址，不是 tether 的

拿到 Client ID 和 Secret（Secret 只显示一次）。

> 一个 OAuth App 只能填一个回调。**回调落在 Dex 上**，以后加别的应用都复用这一个 Dex，
> 不用再注册 OAuth App —— 这正是引入 IdP 的意义。

## 3. Caddy（自动 TLS）

```bash
# /etc/caddy/Caddyfile
auth.example.com {
    reverse_proxy 127.0.0.1:5556
}
term.example.com {
    reverse_proxy 127.0.0.1:8787   # WebSocket 自动支持，不用额外配置
}
```

```bash
sudo systemctl reload caddy
curl -I https://term.example.com     # 证书应已自动签好
```

## 4. Dex

官方没有 Linux 二进制发布，用 Docker：

```yaml
# /etc/dex/config.yaml
issuer: https://auth.example.com
storage:
  type: sqlite3
  config: { file: /var/lib/dex/dex.db }
web:
  http: 0.0.0.0:5556 # 容器内监听；对外只经 Caddy
  allowedOrigins: # ← 必填！见下面的坑
    - 'https://term.example.com'
connectors:
  - type: github
    id: github
    name: GitHub
    config:
      clientID: <GitHub OAuth App 的 Client ID>
      clientSecret: <Secret>
      redirectURI: https://auth.example.com/callback
staticClients:
  - id: tether-web
    name: tether
    public: true # ← 必须。public client 才允许 PKCE、且不要 secret
    redirectURIs:
      - 'https://term.example.com/' # ← 网页根路径，结尾斜杠要有
```

⚠️ **四个最容易卡住的点**：

1. **`web.allowedOrigins` 必须填网页的源。** Dex **默认完全不开 CORS**——不配这项，
   浏览器 fetch `.well-known/openid-configuration` 和 `/token` 会**直接被拦**。
   症状是点了登录毫无反应、只在浏览器 console 里看到 CORS 报错，很难联想到是 IdP 的配置。
   > 中转那边同源所以不用 CORS，但**网页 ↔ Dex 之间始终是跨域的**（`term.*` fetch `auth.*`），
   > 这一层躲不掉。
2. `public: true` **且不写 `secret`** —— 写了 secret 就不是 public client，PKCE 换 token 会被拒
3. `redirectURIs` **精确匹配**，差一个斜杠都不行。网页用的是 `location.origin + location.pathname`，
   部署在根路径就是 `https://term.example.com/`
4. `issuer` 必须和中转的 `OIDC_ISSUER` **完全一致**（尾斜杠也算）

```bash
sudo docker run -d --name dex --restart unless-stopped \
  -p 127.0.0.1:5556:5556 \
  -v /etc/dex:/etc/dex:ro -v /var/lib/dex:/var/lib/dex \
  ghcr.io/dexidp/dex:latest dex serve /etc/dex/config.yaml

# 验证：应返回 JSON，且里面的 issuer 与上面一致
curl -s https://auth.example.com/.well-known/openid-configuration | head -5
```

## 5. 构建网页

在**能跑 pnpm 的机器上**构建（VPS 内存小的话本地构建再传上去）：

```bash
# apps/web/.env
VITE_RELAY_URL=                              # ← 留空！网页由中转托管 = 同源
VITE_OIDC_ISSUER=https://auth.example.com    # 与 Dex 的 issuer 一致
VITE_OIDC_CLIENT_ID=tether-web               # 与 staticClients[].id 一致
```

```bash
pnpm build:web        # 产出 apps/web/dist，整个传到 VPS
```

> `VITE_RELAY_URL` 留空时，网页连当前站点的 `/ws` 并用相对路径调 API —— 正好是同源部署要的。
> `VITE_` 前缀的值**会被打进 bundle**，所以这三个都只能是公开信息（issuer 和 client id 本来就是公开的）。

## 6. 中转

交叉编译一个 linux 二进制（`rustup target add x86_64-unknown-linux-musl`；注意 rusqlite 的
`bundled` 需要目标平台 C 工具链），scp 上去，然后：

```ini
# /etc/systemd/system/tether-relay.service
[Unit]
Description=tether relay
After=network.target

[Service]
Environment=TETHER_DB=/var/lib/tether/tether.db
Environment=OIDC_ISSUER=https://auth.example.com
Environment=OIDC_AUDIENCE=tether-web
Environment=WEB_DIR=/opt/tether/web
Environment=BIND=127.0.0.1
Environment=PORT=8787
Environment=ADMIN_SUBS=
Environment=MAX_USERS=20
ExecStart=/opt/tether/tether-relay
Restart=always
RestartSec=2
User=tether

[Install]
WantedBy=multi-user.target
```

- `OIDC_AUDIENCE` = Dex 的 client id。**不设它中转会拒绝启动** —— 少了 `aud`，
  同一个 IdP 签给别家应用的 token 也能进来。
- **绝不要设 `TETHER_DEV_USER`**（路线 B 有真身份，设了等于全部作废）
- 不需要 `WEB_ORIGIN`：同源，没有跨域

### `ADMIN_SUBS` 怎么填（先有鸡还是先有蛋）

`sub` 是 Dex 分配的，你事先不知道。所以：

```bash
# 1. 先留空启动，登录一次网页，然后
curl -s https://term.example.com/me -H "Authorization: Bearer <浏览器 localStorage 里的 tether.idToken>"
# → {"sub":"CgYxMjM0NTY...","label":"you@example.com",...}

# 2. 把那个 sub 填进 unit 的 ADMIN_SUBS，重启
sudo systemctl restart tether-relay
```

## 7. 加固（证书通了之后尽快做）

1. Cloudflare 两条记录切**橙云**；SSL 模式 **Full (strict)**
2. Caddy 换 **Cloudflare Origin 证书**（不再用自动 HTTPS）
3. **防火墙 443/80 只放行 [Cloudflare IP 段](https://www.cloudflare.com/ips/)** ——
   挡住绕过 CF 直打源站的流量

> 第 3 步不做的话，橙云藏 IP 就是白藏的。按量计费的云（GCP/AWS）尤其要做——
> 被打产生的 egress 是真金白银，详见 [changelog/2026-08-01-deployment-and-idp §10](../changelog/2026-08-01-deployment-and-idp.md)。

## 8. 加人 / 加设备

- **加人**：在 Dex 里管（GitHub connector 的话，就是谁能用 GitHub 登录）。
  中转不维护白名单——首次登录自动建档，只受 `MAX_USERS` 配额约束。
- **加设备**：和路线 A 一样，用户自己在网页里生成令牌，不用找管理员。
  `RELAY_URL=wss://term.example.com`（注意是 `wss://`）。

## 9. 联调排查（大概率会用到）

| 症状                                       | 查什么                                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| **点登录毫无反应**，console 里是 CORS 报错 | Dex 的 `web.allowedOrigins` 有没有填网页的源（**最常见**）                              |
| 点登录跳到 Dex 后报错                      | `redirectURIs` 是否**精确**匹配（尾斜杠！）                                             |
| 换 token 失败 400/401                      | `public: true` 是否设了、`secret` 是否**没写**                                          |
| `/me` 返回 401                             | 中转 `OIDC_ISSUER` 与 Dex `issuer` 是否**逐字符相同**；`OIDC_AUDIENCE` 是否 = client id |
| 中转日志 "拉 JWKS 失败"                    | 中转能否访问 `auth.example.com`（橙云后有时要走公网绕一圈）                             |
| WS 连不上但 API 正常                       | Caddy 是否在 WS 路径上剥了 header；`?token=` 是否带上了                                 |

中转启动时会打印 `JWKS 已缓存：N 把公钥`——**没有这行就是 IdP 没通**，先解决它。

## 10. 这条路线上还没做的

- **管理员控制台页面**：`/admin/*` 接口都在（列用户、删用户、吊销任意设备），
  但网页里没有对应界面，目前只能 curl。
- **审计日志 / 一键批量吊销 / DB 备份 / 监控**：都还没有。
  真要服务别人，这些得先补上（[docs/multi-tenant-design.md](./multi-tenant-design.md) §6 有清单）。
