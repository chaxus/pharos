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

## 快速开始（本地）

前置：Node ≥22、pnpm、Rust(cargo)、每台设备装 `ttyd` + `tmux`。

一条命令起全栈（ttyd + 中转 + agent + 网页），本地开发**不需要跑 IdP**：

```bash
pnpm install
cd apps/relay-rs && cargo build --release && cd ../..
bash scripts/dev.sh          # 然后开 http://localhost:5173
bash scripts/dev-stop.sh     # 停
```

手动起的话：

```bash
# 1) 每台设备本地起一个终端服务（仅绑回环，无需域名）
#    -a + launcher 支持「项目级会话」（每项目一个 tmux 会话+目录）；设备级默认 main
ttyd -p 7681 -i lo0 -W -a -c <user>:<强随机密码> ./scripts/tether-tmux.sh

# 2) 起中转（Rust；生产部署到你的公网机器/VPS）
#    本地开发用 TETHER_DEV_USER 免登录；生产改成 OIDC_ISSUER + OIDC_AUDIENCE
cd apps/relay-rs && cargo build --release
TETHER_DB=./dev.db TETHER_DEV_USER=me@local PORT=8787 ./target/release/tether-relay

# 3) 在网页里「生成设备令牌」，填进 apps/agent/.env（DEVICE_TOKEN=），然后
pnpm --filter @tether/agent start

# 4) 网页
pnpm --filter @tether/web dev
```

生产是**跨域 + 外部 IdP 登录**：网页静态托管在一个域名，中转在云端 VPS，身份由标准 OIDC
（Dex / Logto / 任意）签发，中转本地验签。配置见 [`apps/relay-rs/README.md`](./apps/relay-rs/README.md)
与 [`apps/web/.env.example`](./apps/web/.env.example)。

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
