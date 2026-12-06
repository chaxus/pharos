# Pharos

[English](./README.md) · *原 `agents`*

**法罗斯灯塔——出门在外只有手机时，隔空看到、指挥、验收家里那几台机器上的编码 agent。**

一个网页 (可装成 PWA) 看到所有机器上所有会话的状态；点进去能追问、能在它要动手时远程批准/拒绝、
在不可逆步骤上回答**决策卡**；还能派新任务、把机器上 dev server 的页面代理到手机上看。

长期产品方向是混合架构：保留这套实时控制面（以及「远程 = 本机」的权限不变式），在其上长出自治团队大脑——见
[`notes/proposed/architecture/2026-11-09-autonomous-team-from-noop.md`](./notes/proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。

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

|                   |                                                                          |
| ----------------- | ------------------------------------------------------------------------ |
| **状态看板**      | 多机 × 多会话一眼看全：运行中 / 需要你 / 完成 / 出错                     |
| **手机派活**      | 选机器 + 选项目目录 + 一句话**目标**（或普通任务，支持语音）             |
| **远程批准**      | agent 要跑命令/改文件时，手机上弹卡片，点允许或拒绝                      |
| **决策卡**        | 不可逆步骤（merge、force-push、publish…）用选项 + 推荐提问，不是单纯是否 |
| **Fleet（可选）** | 在设备上种子化团队工作台；后台跑 routines；提高自治级别少打扰你          |
| **页面预览**      | 把设备上 `localhost:5173` 之类的 dev server 代理到手机浏览器             |
| **会话历史**      | 事件流存在中转，随时回放；CLI 重启后旧会话自动 resume，上下文不丢        |
| **日志导出**      | 浏览设备上 agent 自己的 transcript，把任意会话导成 Markdown 或原始 JSONL |
| **token 统计**    | 按天、按模型统计这台机器上**全部**会话的用量——包括你在终端里自己跑的     |

界面支持英文 / 简体中文，明暗主题跟随系统。

从手机派的活就是这台机器上的一次普通会话：CLI 用和 `claude` CLI 相同的系统提示词、
你的 `CLAUDE.md`、你的 `~/.claude/settings.json`、你的权限规则、MCP server 和 slash commands
跑 Claude Agent SDK，写的也是同一份 `~/.claude/projects` transcript。
不因为是远程就额外收紧或放宽：本地会在终端问你的，远程把同一个问题送到你手机上。

## 怎么用

装好之后就只剩这些了——没有要启动的东西，也没有要一直开着的窗口。机器连着，你开一个网页。

**看现在在跑什么。** 手机打开页面：等你拍板的事（工具批准或决策卡）会聚在顶部的**需要你**收件箱，
直接在上面点选项或批准（推荐项会高亮），也可以点标题进完整会话。下面才是每台机器一张卡、每个会话一行。

**给某台机器派目标。** 点**新目标**，**先选 agent**（Claude Code、Codex…——无默认，不选就不开跑），
再选项目目录，再写一句话（可语音）。保持勾选**团队目标**，设备会按 dispatcher 提示词拆解。
取消勾选则是该 harness 上的普通 prompt。额外 ACP agent（Codex / OpenCode / Pi / Goose，magpie 同款）
把 [`templates/harnesses.example.json`](./templates/harnesses.example.json) 合并进
`~/.config/agents/config.json`。

**回答 agent。** 点进会话读它在做什么、直接追问，和在终端里一样。输入框打 `/` 会补全斜杠命令
(`/model`、`/usage`、`/context`、`/compact`……)，所以在手机上打 `/usage` 就能看额度还剩多少。

**批准一条命令（批命令）。** 当 agent 要执行**本机** Claude 配置里需要询问的操作时，会弹卡，
写着确切命令。允许或拒绝。你不决定它就不动；30 分钟没人应答按拒绝。想少问？改那台机器的
`~/.claude/settings.json`——agents 不会另搞一套权限层。

**回答决策（点决策）。** 不可逆 Bash（merge、force-push、publish…）变成选项 + 推荐的决策卡——
点一项，或跳过。与批准共用输入区；同样 30 分钟超时。删仓库 / secrets / `rm -rf /|~` 即使本会话
已解锁其它门禁也仍硬拒。

**看结果。** 工具输出折叠在每次调用下面，点开就能看。想留存就在机器卡上点**日志**，
把整个会话导成 Markdown(给人读) 或原始 JSONL(存档、或回灌给别的工具)。
它们直接来自这台机器上的 transcript，所以**即使看板里的历史被裁剪过，导出的仍然是完整的**。

**看花了多少。** 同一屏的 **token 用量**页按天、按模型给出输入 / 输出 / 缓存 token，
覆盖这台机器上的**全部**会话——包括你自己在终端里跑的那些。想拉进表格就导出 CSV。

**看它做出来的页面。** **预览**把这台机器上的 dev server(`localhost:5173` 之类)
代理到你手机浏览器里。不支持 HMR，手动刷新。

## 装起来

前置：Node ≥ 23、pnpm、一个 Cloudflare 账号 (免费版够用，见 [花销](#花销))、
设备上装好并登录过 [Claude Code](https://claude.com/claude-code)。

**推荐：一键安装**（对齐 Noop 的 `--primary` 体验）

```bash
git clone https://github.com/chaxus/agents.git && cd agents
./install.sh
# 或已有中转：AGENTS_URL=https://agents.<子域>.workers.dev AGENTS_KEY=… ./install.sh
```

会部署/复用 Worker、写 `~/.config/agents/config.json` 与持久的 `vapid.json`（Push 密钥写入 Worker secrets）、`fleet-init`、把 `agents` 链到 `~/.local/bin`，并装常驻服务（macOS launchd / Linux systemd --user）。手机打开中转 URL，粘贴密钥；在设置里打开 Push。

**手工分步**（若你更想自己控每一步）：

**1. 部署中转**(一次性，约 2 分钟)

```bash
pnpm install
cd apps/relay-cf
npx wrangler login
pnpm run deploy                          # 得到 https://agents.<你的子域>.workers.dev
npx wrangler secret put AGENTS_KEY   # 访问密钥，建议 openssl rand -hex 16
```

想绑自己的域名：把 `wrangler.jsonc` 复制成 `wrangler.local.jsonc`(已 gitignore)，加上

```jsonc
"routes": [{ "pattern": "agents.你的域名", "custom_domain": true }],
```

再 `pnpm run deploy` 即可——DNS 和证书 Cloudflare 自动配。

**CI 自动部署（可选）。** 往 `main` 推送即可部署同一份 workers.dev Worker：在仓库 Actions
secrets 里加 `CLOUDFLARE_API_TOKEN`（Workers 编辑权限）。可选
`CLOUDFLARE_ACCOUNT_ID`、`AGENTS_KEY`，以及仓库变量 `AGENTS_READBACK_URL`。没配 token 时
Deploy workflow 会 skip 且保持绿色。用 `wrangler.local.jsonc` 绑的自定义域名仍只能本机部署——
该文件已 gitignore。见 [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)。

**2. 接入每台设备**

```bash
npm i -g @alixex/agents-cli
agents   # 首次会问中转地址和密钥，存 ~/.config/agents/config.json
```

想让它开机自启、崩溃自动拉起 (**人在外面时设备必须一直在线**)：

```bash
agents install   # macOS launchd 或 Linux systemd --user
```

装服务前要全局安装、别用 `npx`——服务指向的是 CLI 启动时所在的目录，而 npm 可能清掉 `npx` 缓存。
想从本仓库的 checkout 跑：`pnpm --filter @alixex/agents-cli start`。

**2b.（可选）在该设备上种子化 fleet 工作台**——只要你想要 routines 与分级自治，而不只是手机派会话：

```bash
agents fleet-init   # 把 templates/fleet 拷到 ~/.config/agents/fleet/（可重复执行）
agents status       # 种子化后会显示自治级别
```

然后照常跑 `agents` / `agents install`。只有 home 已种子化时才会开 tick。之后在
`~/.config/agents/fleet/config.json` 里把级别从 `onboarding` 提到 `assisted` /
`autonomous`。细节见 [Fleet](#fleet可选)。

**3. 手机打开中转地址**，输一次密钥即可。iOS Safari「分享 → 添加到主屏幕」、
Android Chrome「安装应用」可当原生 app 用。

更细的说明见 [`apps/cli/README.md`](./apps/cli/README.md) 和 [`apps/relay-cf/README.md`](./apps/relay-cf/README.md)。

## Fleet（可选）

上面的控制面不用 fleet 也能用。Fleet 是设备上的团队大脑：策略、记忆、routines，以及选择卡何时可自行作答。

```bash
agents fleet-init
# 需要时改 ~/.config/agents/fleet/config.json，然后：
agents                 # 或 agents install — tick 与中转连接一起跑
```

| 自治级别             | 会变什么                                                 |
| -------------------- | -------------------------------------------------------- |
| `onboarding`（默认） | 自生成工作多半等你批；枢纽类 housekeeping routine 仍可跑 |
| `assisted`           | 业务选择卡可跟推荐走，不再每次叫醒你                     |
| `autonomous`         | 同上，且自生成 routine 可不经批量批准直接派活            |

在 `fleet/config.json` 里先设 `"dispatch": { "harness": "claude" }`（或 `codex`…），routines
才可以开 session——与手机相同：没有静默默认 agent。

**永远不会「全部自动」的部分**

- 硬门禁：merge / force-push / publish… 仍要决策卡（可批准集）。你点允许一次后，只在**本会话**内放开。
- 永锁：`gh repo delete`、`gh secret`、`rm -rf /` 或 `~`，以及 `gates.extra`——卡片解不开。
- 普通工具询问仍跟 `~/.claude/settings.json`。提高 fleet 自治**不会**设 `bypassPermissions`。

agent 读的策略文：`~/.config/agents/fleet/policies/autonomy.md`（来自
[`templates/fleet`](./templates/fleet)）。架构：
[`notes/proposed/architecture/2026-11-09-autonomous-team-from-noop.md`](./notes/proposed/architecture/2026-11-09-autonomous-team-from-noop.md)。

## 花销

**不管多少人用，作者都不产生费用——这是结构决定的，不是慷慨。** 这里没有一个"服务"要运营：
每个人把中转部署到**自己的** Cloudflare 账号、在**自己的**机器上跑 CLI，
fork 的流量算在 fork 头上。谁的用量都落不到别人账单上，数据也不经过任何第三方。

至于**你自己**这份部署：免费额度是一个账号真实用量的很多倍——账号数变多之后这个结论还站不站得住，
见 [`notes/implemented/architecture/2026-08-09-communication-transport.md`](./notes/implemented/architecture/2026-08-09-communication-transport.md)。

| 资源                | 免费额度 / 天      | 一天真实使用大概是            |
| ------------------- | ------------------ | ----------------------------- |
| Worker 请求         | 100,000            | 几百 (每次开页面 + WebSocket) |
| Durable Object 请求 | 100,000            | 每条会话事件一次              |
| Durable Object 计算 | 13,000 GB-s        | 没消息时它是睡着的            |
| DO SQLite 存储      | 5 GB、10 万行写/天 | 历史按每会话 1500 条封顶      |

静态资源"免费且不限量"。本仓库的 `run_worker_first` 已经收窄，
把控制台自己的 JS / CSS / 图标留在这条免费路径上，而不是变成计费的 Worker 调用。

### 别人用不了你这份部署

这一节说的是默认的纯密钥模式。(开了 GitHub 登录之后，隔离改靠路由——每个账号的数据存在自己的存储里，不管谁找到这个 URL 都碰不到别的账号。两种模式可以同时开着。)

不是"不该用"，是**用不了**。控制台、WebSocket、预览隧道没有你的 `AGENTS_KEY` 一律 `401`；
陌生人访问只能看到一张介绍页。npm 包里**没有内置任何中转地址**，所以 CLI 必须由人主动填一个；
填了你的地址但没有密钥，握手就失败——此时 CLI **直接停下而不是反复重连**，
所以一次手滑不会变成持续的流量。

反过来说，这把密钥**就是**身份：拿到的人能看到你的机器、也能给它们派活。
用 `openssl rand -hex 16` 生成，像对待 SSH 私钥一样对待它。128 位是猜不出来的——
所以威胁不是"猜密钥"，而是"量"。

### 有人一直爆破怎么办

两个事实决定了答案，值得先知道再设计：

- **免费额度下你不会被扣费。** 一天超过 10 万请求后，Cloudflare 会停止调用 Worker 并返回
  [Error 1027](https://developers.cloudflare.com/workers/platform/limits/)——那是**停服，不是账单**。
  只有付费套餐超额才变成钱。
- **在 Worker 里拦截省不下钱。** 等你的代码返回 `401` 时，这个请求**已经计费了**。
  应用层限流保护的是**密钥**，不是**账单**。真正管用的只有 Cloudflare 自己那几层：
  WAF 自定义规则和速率限制规则跑在 [Worker 之前](https://developers.cloudflare.com/waf/feature-interoperability)，
  被它们拦掉的请求**不计入** Worker 请求数。

所以如果你预期会被针对，就在前面加一条速率限制规则——这需要**自定义域名**
(`workers.dev` 子域不是你的 zone，WAF 规则对它不生效；这也是 `wrangler.jsonc` 让你
绑了域名之后关掉 `workers_dev` 的原因)。有现成脚本：

```bash
cd apps/relay-cf
CLOUDFLARE_API_TOKEN=... bin/protect.sh    # 域名从 wrangler.local.jsonc 里读
```

token 只需要**一个**权限——**Zone / Rate Limiting Rules / Edit**，作用域是你域名所在的 zone；
在 [API Tokens](https://dash.cloudflare.com/profile/api-tokens) → Create Token → Custom token 里建。
`wrangler login` 的凭据不够用，这是刻意的：它只有 `zone (read)`。

装上的规则是：同一 IP 在 10 秒内对 `/api/login` 超过 20 次 → 封 10 秒。
这已经是免费版的上限（一条规则、10 秒窗口、10 秒封禁、只能 Block）。
已有规则时它会拒绝覆盖，除非你加 `--force`。付费版窗口能更长，到那时再调。

预期要摆正：这挡的是**单一来源**的爆破。分布式的得上 Managed Challenge 或
Under Attack 模式，这个脚本不碰那些。

应用内部则把这条免鉴权路径压到最省：每次尝试**一个** Durable Object 往返，而不是两个。
这个细节比听起来重要——限流原本每猜错一次要两个 DO 请求，
等于**放大了**它本该抑制的那种滥用的成本。

**介绍页是唯一会计费的公开面。** 一次访问 = 一个 Worker 请求。
部署默认是私有的 (`noindex`，且 `PUBLIC_SITE_URL` 不设)，只有你主动选择被收录才涉及这条。

真正花钱的地方是你的 Claude 订阅或 API 用量——agent 跑在你的机器上、用你的账号，
和你自己在那台机器上敲这个 prompt 完全一样。**token 用量**那一屏就是为了让这个数字在手机上可见。

## CLI 是给脚本用的接口

```bash
agents help              # 命令、配置、环境变量、退出码
agents status --json     # 机器可读：中转地址、配置来源、fleet、服务状态
agents fleet-init        # 从 templates 种子化 ~/.config/agents/fleet（可重复）
agents install           # 后台服务（开机自启，崩了自动重启）
```

退出码：`0` 成功 · `1` 运行失败 · `2` 用法错误或缺配置。
设了 `AGENTS_URL` 和 `AGENTS_KEY` 就完全不用交互——stdin 不是终端时这是必需的，
那种情况下 CLI 会直接报错退出而不是挂在那里等你回答。

## 目录

| 部件         | 目录                | 说明                                                                                         |
| ------------ | ------------------- | -------------------------------------------------------------------------------------------- |
| **中转**     | `apps/relay-cf`     | CF Worker + Durable Object：托管网页、WS 双向路由、会话历史 (DO SQLite)、预览隧道            |
| **网页**     | `apps/relay-cf/web` | ranui 组件 + builder 响应式，vite 构建后由同一个 Worker 托管                                 |
| **设备 CLI** | `apps/cli`          | 出站连中转 + 用 Claude Agent SDK 托管会话 + 权限转发 + 预览隧道，npm 包 `@alixex/agents-cli` |
| **协议**     | `packages/protocol` | 三方共享的线协议类型，**单一事实来源**，npm 包 `@alixex/agents-protocol`                     |
| **Fleet**    | `packages/fleet`    | 自治分级、决策卡解析、不可逆 Bash 门禁，npm 包 `@alixex/agents-fleet`                        |
| **模板**     | `templates/fleet`   | `agents fleet-init` 的种子 → `~/.config/agents/fleet/`（agents / memory / 策略）             |

## 安全

- 默认访问靠单一共享密钥 `AGENTS_KEY`：网页登录换 HttpOnly cookie，设备 CLI 走 `x-agents-key` 头，比较用常数时间。这是"fork 一条命令部署"成立的原因——不用注册身份提供方、不用运营账号系统。
- 可选：改用共享身份服务走 GitHub 登录。每个账号的设备和历史各自路由到独立存储，不是从共享存储里过滤出来的——隔离是结构性的，不是一处可能漏掉的权限判断。默认关闭，开了之后共享密钥仍然能用，fork 不需要二选一。**进行中**——设计见 [`notes/implemented/feature/2026-08-09-github-login-cli-pairing.md`](./notes/implemented/feature/2026-08-09-github-login-cli-pairing.md)。
- 设备只做**出站**连接：没有入站端口、不用公网 IP、不用隧道。
- 密钥卫生：`.dev.vars`、`*.local.*`、`.agents-key.local`、`wrangler.local.jsonc` 均已 gitignore，**永不提交**。
- 它能让远端 agent 在你机器上跑命令、改文件。**权限完全按这台机器自己的 claude 配置来**——
  远程不额外收紧也不额外放宽，也**不提供第二处地方**让你再配一遍：本地会在终端问你的，
  远程就把同一个问题送到手机上。要改就改 `~/.claude/settings.json`。
  威胁模型见 [SECURITY.md](./SECURITY.md)。

## 让这份部署被收录

`/` 介绍页默认带 `noindex`，所以你 fork 出来的部署是私有的，也不会跟别人那份同样文案的副本抢排名。
想公开就设一个 Worker 变量：

```jsonc
"vars": { "PUBLIC_SITE_URL": "https://agents.example.com" }
```

设了之后 `robots.txt` 放开、`/sitemap.xml` 开始输出、页面加上 canonical。
`/app` 控制台**在任何部署上都不可被收录**。

## 复盘记录

关键决策与踩坑记录在 [`notes/`](./notes)——包括两次被实际使用否决的方案，
以及"安装步骤本身就是产品的一部分"这个贯穿始终的约束。

## 许可证

[MIT](./LICENSE)
