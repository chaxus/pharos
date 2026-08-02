# @agents/agent — 设备端

常驻每台设备的守护进程。**主动出站**连到中转、注册一个 `deviceId`（因此设备无需公网 IP / 域名 / 入站端口）。收到网页发来的终端会话请求时，在本地连接 ttyd，把中转协议 ↔ ttyd 协议互译，双向桥接终端 I/O。

**复用 ttyd + tmux**：不用原生 node-pty；终端会话跑在 tmux 里，熄屏/断线不丢工作。

## 前置

每台设备本地起一个 ttyd（仅绑回环，无需域名），里面跑 tmux 持久会话：

```bash
brew install ttyd tmux   # 或对应包管理器
# 用仓库里的 launcher（scripts/agents-tmux.sh）+ -a，支持项目级会话
ttyd -p 7681 -i lo0 -W -a -c <user>:<强随机密码> /绝对路径/scripts/agents-tmux.sh
```

- `-i lo0` 只绑回环，外部不可达（唯一入口是本机 agent）。
- `-W` 允许写（交互终端）。
- `-a` 允许 ws 传参：agent 把「会话名/目录」传给 launcher → `tmux new-session -A -s <项目> -c <目录>`。
- 不传参（设备级终端）→ launcher 默认会话 `main`。项目由网页端手动添加。

## 配置

`cp .env.example .env` 后填写：

| 变量           | 必填 | 默认                    | 说明                                                                 |
| -------------- | ---- | ----------------------- | -------------------------------------------------------------------- |
| `RELAY_URL`    | ✅   | —                       | 中转地址，如 `wss://relay.example.com`（本地 `ws://127.0.0.1:8787`） |
| `DEVICE_TOKEN` | ✅   | —                       | 本设备独立可吊销令牌（在网页「我的设备」里自助生成，明文只显示一次） |
| `DEVICE_ID`    |      | 主机名                  | 自报标识，仅兼容用——归属由中转按令牌查库确定                         |
| `DEVICE_NAME`  |      | = DEVICE_ID             | 自报名字，仅兼容用——同上                                             |
| `TTYD_URL`     |      | `http://127.0.0.1:7681` | 本地 ttyd 地址                                                       |
| `TTYD_CRED`    |      | 空                      | ttyd 的 basic-auth，格式 `user:pass`                                 |

## 运行

```bash
pnpm --filter @agents/agent start
```

装成开机自启服务（各平台自选，如 macOS LaunchAgent / Linux systemd user unit），`Restart=always`。

## 工作原理

```
中转 --pty.open/input/resize/close--> agent --(ttyd 协议)--> 本地 ttyd(+tmux)
中转 <--pty.data/exit----------------- agent <--(ttyd 协议)-- 本地 ttyd
```

- 收 `pty.open{sid,cols,rows}` → 连本地 ttyd（`GET /token` → `WS /ws` 子协议 `tty` → 首帧 `{AuthToken,columns,rows}`）。
- 网页输入 → `'0'+data` 写给 ttyd；ttyd 输出 `'0'+data` → `pty.data` 回中转。
- 每个 `sid` 一条到 ttyd 的连接；断开互相清理。

## 多设备

一台机器跑一个 agent，各自 `DEVICE_TOKEN` 不同，都连同一个中转 → 网页里出现多台设备（按你的账号隔离）。**加设备 = 在网页里生成一枚设备令牌 + 在新机器上装 ttyd + 跑一个 agent**，不需要任何新域名 / 隧道 / 网页改动，也不用找管理员。

> 安全：`DEVICE_TOKEN` 本身就是每设备独立、可单独吊销的令牌（删设备即失效）；它是远程 shell 入口，分享给他人时以受限用户 / 容器运行。见根目录 [SECURITY.md](../../SECURITY.md)。
