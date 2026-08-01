# tether

从手机（或任意浏览器）安全地连回你自己的电脑终端 —— **一个网页管理所有设备**。

每台设备主动拨出连到一个中转，网页只连中转、按设备选择并打开终端。加一台机器 = 在它上面跑一条 agent 命令，**不用给每台机器配域名**。终端跑在 tmux 里，熄屏断线不丢工作。命令的输入/输出可选记进浏览器 IndexedDB，可查看、可导出。

> ⚠️ 这本质是一个**远程 shell** 工具，请按对待 SSH 暴露的谨慎程度部署。见 [SECURITY.md](./SECURITY.md)。

## 架构

```
   浏览器(一个域名, 一次登录)
        │  WSS
        ▼
   中转 (relay, Rust)  ── 按 deviceId / 会话 sid 双向路由
        ▲  ▲
   出站│  │出站注册
  设备A   设备B     每台设备: agent(拨出) + 本地 ttyd(仅 loopback) + tmux
```

| 部件              | 目录                | 语言     | 说明                                                                                            |
| ----------------- | ------------------- | -------- | ----------------------------------------------------------------------------------------------- |
| **relay（中转）** | `apps/relay-rs`     | Rust     | 公网碰头点，验身份并按设备路由。只转发、不存储终端内容。无 GC、微秒级、静态二进制 (~4.3MB)。    |
| **agent（设备）** | `apps/agent`        | TS(Node) | 常驻每台设备，主动出站连中转、注册 deviceId；把网页的终端会话桥接到本地 ttyd（复用 ttyd+tmux）。 |
| **web（网页）**   | `apps/web`          | TS       | 设备门户 + 自渲染终端 (xterm) + 命令日志 (IndexedDB) + OIDC 登录（PKCE）。                      |
| protocol          | `packages/protocol` | TS       | 三方共享的线协议类型（单一事实来源）；中转的 Rust serde 结构体镜像它。                          |

## 快速开始

前置：Node ≥22、pnpm、Rust(cargo)、每台设备装 `ttyd` + `tmux`。

**改代码 / 先看看效果** —— 一条命令起全栈，不需要 IdP、不需要公网：

```bash
pnpm install
cd apps/relay-rs && cargo build --release && cd ../..
pnpm dev          # ttyd + 中转 + agent + vite，然后开 http://localhost:5173
pnpm dev:stop     # 停
```

**真正拿来用** —— 完整步骤见 **[上手指南](./docs/getting-started.md)**。两条路线：

| | 路线 A · 自用（推荐） | 路线 B · 公开给别人用 |
|---|---|---|
| 网络 | **Tailscale 内网**，不用公网/域名 | 公网 VPS + 域名 + TLS |
| 身份 | Tailscale 就是门 | 外部 OIDC（Dex/Logto） |
| 上手 | **~20 分钟** | 半天起步 |

路线 A 的关键：中转带上 `WEB_DIR` 就会**顺带托管网页**，所以
不需要 Vercel / Cloudflare Pages / 另跑一个 vite——**一个二进制搞定全部**，也没有跨域问题。

```bash
TETHER_DB=~/.tether/tether.db TETHER_DEV_USER=me \
WEB_DIR=$(pwd)/apps/web/dist BIND=<你的 tailnet IP> \
./apps/relay-rs/target/release/tether-relay
```

> ⚠️ `TETHER_DEV_USER` 会跳过身份验签，靠的是"网络层已经是门"。
> **`BIND` 必须绑内网地址**，绝不能 `0.0.0.0` + 公网 IP。详见 [SECURITY.md](./SECURITY.md)。

## 部署与费用

中转需要一个**公网 host**（设备与网页都要能连到它）。Rust 中转是个 ~900KB 静态二进制，跑在任意 Linux 主机上：

- **你已有的 VPS**（如一台已在跑别的服务的小 VPS）：交叉编译到目标架构，scp 二进制 + 一个 systemd unit + 反代 (Caddy 自动 TLS 或 Cloudflare 橙云子域)。**$0 边际成本**。
- 或任意 $4/月 VPS / 免费 PaaS。

设备侧、网页侧均 **$0**（设备只出站，无需隧道/域名/入站端口）。

## 安全

- 两侧都鉴权：网页侧由外部 IdP 签发 JWT、中转本地 RS256 验签（校验 `iss`/`aud`/`exp`）；agent 侧每设备一个独立、可吊销的令牌。
- 传输全程 WSS/TLS；设备无入站端口（只出站）。
- 密钥卫生：令牌/密码走环境变量或本机文件；`.env`、`*.local.*` 已在 `.gitignore`，**永不提交**。
- 它是远程 shell：分享给他人时以受限用户 / 容器运行 agent。完整威胁模型见 [SECURITY.md](./SECURITY.md)。

## 复盘记录

关键决策与踩坑记录在 [`changelog/`](./changelog)，便于复盘与检查。

## 工程约定

pnpm monorepo（`packages/**` + `apps/**`，中转 Rust 独立 Cargo 项目），TypeScript strict + ESM，oxlint + prettier。`packages/protocol` 是线协议单一事实来源，中转 Rust 侧 serde 镜像它。

## 许可证

[MIT](./LICENSE)
