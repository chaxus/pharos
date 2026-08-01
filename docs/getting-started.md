# 上手指南

从零到「手机上打开自己电脑的终端」。**先选路线**，两条路线的工作量差一个数量级。

| | 路线 A · 自用 | 路线 B · 公开给别人用 |
|---|---|---|
| 适合 | 自己的几台机器 | 要给不认识的人用 |
| 网络 | **Tailscale 内网**，不需要公网 | 公网 VPS + 域名 + TLS |
| 身份 | Tailscale 就是门 | 外部 OIDC（Dex/Logto） |
| 要准备 | 一个 Tailscale 账号 | 域名 + VPS + IdP + 反代 |
| 上手时间 | **~20 分钟** | 半天起步 |

> 绝大多数人要的是 **A**。B 见 [apps/relay-rs/README.md](../apps/relay-rs/README.md) 和
> [deployment-progress.md](./deployment-progress.md)。
> 为什么这么分，见 [changelog/0007](../changelog/0007-positioning-and-competitive-review.md)。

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
> 这是已知限制，见 [changelog/0007](../changelog/0007-positioning-and-competitive-review.md)。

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
（历史上有个 resize 竞态会导致首屏错乱，已修复，见 [changelog/0002](../changelog/0002-lessons.md)。）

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
