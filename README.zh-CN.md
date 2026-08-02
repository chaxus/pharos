# agents

[English](./README.md)

出门在外只有手机时，**看到、指挥、验收**家里那几台机器上的编码 agent。

一个网页 (可装成 PWA) 看到所有机器上所有会话的状态；点进去能追问、能在它要动手时远程批准/拒绝；
还能派新任务、把机器上 dev server 的页面代理到手机上看。

```
   手机 / 任意浏览器  ──►  https://<你的域名或 workers.dev>
                              │  中转 = Cloudflare Worker + Durable Object
                              │  (托管网页 + WS 路由 + 会话历史)
                              ▼
   家里每台 Mac / Linux  ──►  一条命令跑起 CLI(出站连接，无需公网 IP / 端口 / 隧道)
                              └─ 内嵌 Claude Agent SDK 托管会话
```

**设备端只装这一个 CLI**，不需要 ttyd、tmux、Tailscale、VPN 或任何额外 app。

## 能做什么

|              |                                                                   |
| ------------ | ----------------------------------------------------------------- |
| **状态看板** | 多机 × 多会话一眼看全：运行中 / 等批准 / 完成 / 出错              |
| **手机派活** | 选机器 + 选项目目录 + 写任务 (支持语音输入)                       |
| **远程批准** | agent 要跑命令/改文件时，手机上弹卡片，点允许或拒绝               |
| **页面预览** | 把设备上 `localhost:5173` 之类的 dev server 代理到手机浏览器      |
| **会话历史** | 事件流存在中转，随时回放；CLI 重启后旧会话自动 resume，上下文不丢 |

界面支持英文 / 简体中文，明暗主题跟随系统。

## 快速开始

前置：Node ≥ 23、pnpm、一个 Cloudflare 账号 (免费版够用)、设备上装好并登录过 [Claude Code](https://claude.com/claude-code)。

**1. 部署中转**(一次性，约 2 分钟)

```bash
pnpm install
cd apps/relay-cf
npx wrangler login
pnpm deploy                          # 得到 https://agents.<你的子域>.workers.dev
npx wrangler secret put AGENTS_KEY   # 访问密钥，建议 openssl rand -hex 16
```

想绑自己的域名：把 `wrangler.jsonc` 复制成 `wrangler.local.jsonc`(已 gitignore)，加上

```jsonc
"routes": [{ "pattern": "agents.你的域名", "custom_domain": true }],
```

再 `pnpm deploy` 即可——DNS 和证书 Cloudflare 自动配。

**2. 接入每台设备**

```bash
npm i -g @alixex/agents-cli
agents   # 首次会问中转地址和密钥，存 ~/.config/agents/config.json
```

想让它开机自启、崩溃自动拉起 (**人在外面时设备必须一直在线**)：

```bash
agents install   # 装成 launchd 常驻服务(macOS)
```

装服务前要全局安装、别用 `npx`——服务指向的是 CLI 启动时所在的目录，而 npm 可能清掉 `npx` 缓存。
想从本仓库的 checkout 跑：`pnpm --filter @alixex/agents-cli start`。

**3. 手机打开中转地址**，输一次密钥即可。iOS Safari「分享 → 添加到主屏幕」、
Android Chrome「安装应用」可当原生 app 用。

更细的说明见 [`apps/cli/README.md`](./apps/cli/README.md) 和 [`apps/relay-cf/README.md`](./apps/relay-cf/README.md)。

## 目录

| 部件         | 目录                | 说明                                                                                           |
| ------------ | ------------------- | ---------------------------------------------------------------------------------------------- |
| **中转**     | `apps/relay-cf`     | CF Worker + Durable Object：托管网页、WS 双向路由、会话历史 (DO SQLite)、预览隧道              |
| **网页**     | `apps/relay-cf/web` | ranui 组件 + builder 响应式，vite 构建后由同一个 Worker 托管                                   |
| **设备 CLI** | `apps/cli`          | 出站连中转 + 用 Claude Agent SDK 托管会话 + 权限转发 + 预览隧道，npm 包 `@alixex/agents-cli` |
| **协议**     | `packages/protocol` | 三方共享的线协议类型，**单一事实来源**，npm 包 `@alixex/agents-protocol`                       |

<details>
<summary>仓库里还有一套上一代实现 (Rust 中转 + ttyd 终端)</summary>

`apps/relay-rs`(Rust 中转，含 OIDC 多租户)、`apps/agent`(ttyd 桥接)、`apps/web`(xterm 终端)
是转向 CF 之前的实现，作为沉淀保留、不再演进。转向的原因和取舍见
[changelog/2026-08-02-pivot-to-cloudflare](./changelog/2026-08-02-pivot-to-cloudflare.md)。

</details>

## 安全

- 访问靠单一共享密钥 `AGENTS_KEY`(自用场景刻意不上 OIDC)：网页登录换 HttpOnly cookie，设备 CLI 走 `x-agents-key` 头，比较用常数时间。
- 设备只做**出站**连接：没有入站端口、不用公网 IP、不用隧道。
- 密钥卫生：`.dev.vars`、`*.local.*`、`.agents-key.local`、`wrangler.local.jsonc` 均已 gitignore，**永不提交**。
- 它能让远端 agent 在你机器上跑命令、改文件。**权限完全按这台机器自己的 claude 配置来**——
  远程不额外收紧也不额外放宽：本地会在终端问你的，远程就把同一个问题送到手机上。
  可在 `~/.config/agents/config.json` 里用 `permissionMode` 覆盖。威胁模型见 [SECURITY.md](./SECURITY.md)。

## 复盘记录

关键决策与踩坑记录在 [`changelog/`](./changelog)——包括两次被实际使用否决的方案，
以及"安装步骤本身就是产品的一部分"这个贯穿始终的约束。

## 许可证

[MIT](./LICENSE)
