# 2026-08-01 — 架构演进决策

Status: superseded — 自建 VPS 中转被 [2026-08-02 转向 CF 托管 + 单 CLI](../../implemented/architecture/2026-08-02-pivot-to-cloudflare.md) 取代；此处保留的是被否决的方案（全远程桌面 / 自建适配层）及其否决理由。

## 目标

人不在电脑前时，用手机/浏览器安全地连回自己的电脑执行任务（跑 CLI、agent、任意命令），并希望**一个网页管理多台设备**。

## 决策演进（每一步都是被上一步的局限逼出来的）

### 1. 先评估三档方案

- 自建中转（功能定制，但能力天花板 = 写进去的东西，且要长期维护 agent 适配层——工具变动快，是维护跑步机）。
- 全远程桌面（VNC/RustDesk）——全能但手机体验差、无语音、无 agent 管理。
- **Web 终端**（ttyd 把真实终端开到浏览器）——能力天花板 = 整台电脑，自动继承所有 agent 工具升级，零适配层维护。

**取 Web 终端**：通用性最强、不写死适配器。

### 2. 单机方案：ttyd + Cloudflare Tunnel + Access

- ttyd(仅绑 loopback) + tmux(会话持久) + cloudflared 隧道 + Cloudflare Access(身份门禁)。
- 双平面鉴权：设备侧隧道凭证 + 浏览器侧 Access 身份，在 CF 边缘汇合。
- 跑通了、$0、双重门。**但**：一台机器一个域名，加设备要新建子域+隧道+Access，日志各存各的。

### 3. 关键转折：多设备单页面 → 中央中转

- "一个网页管所有设备、加设备不用新域名" 单机方案撑不住。
- 必须走**中央中转**：设备**主动出站**连中转注册 deviceId（穿透 NAT，无需各自域名），网页只连中转、按设备路由。
- 这正是最初"自建中转"存在的理由——需求绕了一圈回到它，但这次是被真实需求驱动。

### 4. 关键实现选择：agent 桥接本地 ttyd，而非 node-pty

- agent 不用原生 node-pty（要编译、跨版本风险），而是**在本地连接 ttyd 的 WebSocket**，把中转协议 ↔ ttyd 协议互译。
- 白捡：复用 ttyd + tmux（会话持久、熄屏不丢），agent 变成纯桥接、无原生依赖。

### 5. 中转实现：CF DO → 便携 Node → Rust

- 先写 Cloudflare Worker + Durable Object（含 WebSocket Hibernation 省成本）——但 DO 需 Workers Paid、且 hibernation 让状态管理复杂、踩了坑（见 2026-08-01-lessons）。
- 中转本质只是个**公网碰头点**，不锁 CF：便携 Node 版可跑任意免费 PaaS/VPS = $0。
- 追求极致 → **Rust**（tokio + axum）：无 GC 延迟确定、静态二进制 ~900KB、内存最小。跑通后删掉 Node/CF 版，保持单一实现。
- 部署：中转是小静态二进制，塞进已有的 VPS + systemd + 反代即可，$0 边际。

## 现状

- 三部件：`apps/relay-rs`(Rust 中转) + `apps/agent`(设备桥接) + `apps/web`(网页，建设中)。
- 核心传输链路（网页→中转→agent→ttyd→tmux）已 headless 验证通过。
- 定位为开源(MIT) 自托管项目。
