# CLAUDE.md — agents

## 是什么

开源 (MIT) 的**多机 agent 管理台**：人在外面只有手机时，看到、指挥、验收家里几台机器上的编码 agent。
一个网页 (PWA) 看全所有机器 × 所有会话的状态，点进去能追问、能远程批准工具调用、能派新任务、
能把设备上的 dev server 页面代理到手机。

**当前栈**(2026-08-02 转向，见 `changelog/2026-08-02-pivot-to-cloudflare.md`)：

```
手机/浏览器 ──WSS──► CF Worker + Durable Object ──WSS(出站)──► 每台设备一个 CLI
                     (托管网页 + 路由 + 会话历史)              (内嵌 Claude Agent SDK)
```

设备端**只装这一个 CLI**——没有 ttyd、tmux、Tailscale。这条约束是两次方案被实际使用否决换来的：
**安装步骤本身就是产品的一部分**，网页打开就能用 + 每台设备一条命令是上限，多一步都不行。

## 布局

- `packages/protocol` — 三方线协议类型，**单一事实来源**。消息形状全在 `control.ts`
  (CliToRelay/RelayToCli/WebToRelayCtl/RelayToWebCtl，会话事件 user/text/tool/permission/decision/status/result)，
  `index.ts` 只是入口 + `parseMessage`。纯 TS 消费。
- `apps/relay-cf` — **中转**：CF Worker(`src/index.ts` 鉴权 + 路由) + 单实例 Durable Object。
  `src/hub.ts` 只做 WS 路由与扇出;所有 SQL 和容量策略在 `src/storage.ts`。
  鉴权 = 单一共享密钥 `AGENTS_KEY`：网页换 HttpOnly cookie，CLI 走 `x-agents-key` 头，常数时间比较。
  `wrangler.jsonc` 只放通用配置 (开源 fork 可直接用)，个人域名放 `wrangler.local.jsonc`(gitignore)，
  `bin/deploy.sh` 先 vite build 再优先用 local 配置。
- `apps/relay-cf/web` — 网页源码 (vite 构建 → `public/`，**产物已 gitignore**)。**两个入口**:
  `index.html` = `/` 的公开介绍页 (**零 JS**,给爬虫/AI/慢网络看，全站唯一可被索引的页),
  `app.html` = `/app` 的控制台本体 (永远 noindex)。已登录访问 `/` 会 302 到 `/app`,
  旧书签和已装的 PWA 不受影响。分层：
  `store.ts` = 状态 + 动作 + relay 连接;`views/*` 每屏一个纯视图函数、只依赖 store;
  `lib/*` 是无 DOM 依赖的工具。样式按屏拆在 `web/styles/*.css`,`style.css` 只做汇总 import;
  介绍页单独走 `styles/landing.css`(自己 import token 层，因为它不加载 JS)。
  组件用 ranui(builder 的 signal/For/Show,r-button/r-select/r-icon/r-theme-switch/message)。
  **设计口径**:颜色/间距/圆角/阴影/动效**一律用 `--ran-*` token**(Geist，明暗自动),
  唯一的本地尺度 (字号 `--text-*`、层级 `--z-*`) 定义在 `styles/base.css`,别处不许再造值;
  蓝色只留给链接和焦点环，`--ran-color-primary` 是唯一强调色;状态灯统一用 `.dot` 一个原语。
  i18n 见 `web/lib/i18n.ts`:**英文是基准字典**。
- `apps/cli` — 设备端 CLI：出站连中转、用 Agent SDK 托管会话 (`src/session.ts`)、权限请求转发到网页、
  预览隧道、launchd 常驻服务。配置 `~/.config/agents/config.json`。
  `src/profiles.ts` 是**可选的** provider profile(派活时选 DeepSeek 等,不选就是本机默认)——
  密钥只留设备,线上只走名字,见下面「派活参数 vs 配置」。
  `src/transcripts.ts` 读设备上 agent 自己的 transcript(日志索引 / 分块导出 / token 统计)——
  **日志的权威副本在设备上，不在中转**,见下面「日志与 token」。
  命令行门面在 `src/cli.ts`(参数解析 / `help` / `version` / `status`),**它是给脚本和别的 agent 用的接口**:
  退出码 0 成功 / 1 运行失败 / 2 用法或配置错误;`status --json` 输出机器可读快照且**绝不打印密钥**;
  stdin 不是 TTY 且没配置时直接退 2，不再交互提问 (launchd 下提问 = 永久卡死)。

## 工程约定

- pnpm monorepo(`packages/**`+`apps/**`)；Rust 中转是独立 Cargo 项目 (pnpm 忽略)。
- TS strict + ESM；oxlint + prettier(单引号、分号、tabWidth 2、printWidth 120、trailingComma all)。
- 跨包用 `@agents/*`；Node 侧 (NodeNext) 相对导入带 `.ts` 后缀。
- **注释、console 输出、面向用户的字符串一律英文**;中文只作为 i18n 的一门语言存在于字典里。
- **先看 ranuts 有没有**再自己写工具函数。已在用：`debounce`、`deferred`/`withTimeout`/
  `withTimeoutFallback`(替代手写的 Promise+setTimeout，它保证清理定时器)、`crc32`。
  ranuts 在 workerd 里可用 (已实测),Worker 侧也能 `import from 'ranuts/utils'`。
- **单文件不超过 ~500 行**(测试不受此限);超了按职责拆。
- 网页文案一律写成 `.text(() => t('key'))` 而非 `.text(t('key'))`——后者不随语言切换更新。
- **不要用 `document.getElementById` 取自己创建的元素**:builder 有 `createRef()` + `.ref(holder)`,
  拿到的就是那个 builder 产出的节点，改 id 也不会静默失效。全应用只有挂载点用一次 getElementById。
- 需要挂载后命令式接线的元素 (语音、autosize) 要放在 `display` 切换的常驻层里，
  **不能**用 `Show`(它会卸载 DOM)。

## 日志与 token(2026-08-02 加)

**权威日志在设备上，不在中转。** Agent SDK 写的是
`~/.claude/projects/<slug>/<sessionId>.jsonl`——和 claude CLI、VS Code 插件**同一份、未截断**,
每条消息带 `usage`。中转 DO 里那份是**有损副本**(每会话 1500 条、单条 2 万字符、读取 700KB 预算),
只用于实时扇出和快速回放。所以导出和 token 统计**一律从设备读**,别去加固中转那份。

- 协议里 `dev.req` / `dev.res` 是唯一的「网页向设备提问」通道 (`log.index` / `log.read` / `usage.stats`),
  中转只转发不存储。回包**只送给发问的那个网页**,不广播——日志里有路径和花费。
- `log.read` 分块 + base64:UTF-8 字符会跨块，**不能逐块 decode 成字符串**,要全部收齐再解码。
- 路径必须校验在 `~/.claude/projects` 内且以 `.jsonl` 结尾。**浏览器不是信任边界**,共享密钥才是。
- **只统计 token，不统计钱**:transcript 记 usage 不记价格，内置价目表会静默过期。
  花费只在 agents 托管的那轮从 SDK 的 `modelUsage` 如实报。
- 统计覆盖**本机全部会话**(含你在终端/编辑器里直接跑的),这是手机上真正想知道的。
- 协议的 `agent` 字段目前只有 `'claude'`,是留给 codex 等的扩展位。

## 远程 = 本机 (不是"差不多",是完全一致)

产品前提：**从手机派的活，就是这台机器上的一次普通会话**,跟直接用 claude CLI / VS Code 插件
不应有任何可感差异。**配置只有一份——本机的 claude 配置**;agents 不提供第二处地方配权限。

`session.ts` 的 `query()` 里**默认只传四个选项**:`cwd`、`resume`、`systemPrompt`、`canUseTool`。
这条被单测钉死(`Object.keys(options).sort()`),多传一个都会红。改之前先读完这一段：

- **`settingSources` 不传**。SDK 0.3.220 省略它 = 加载全部来源 (= CLI 默认),
  CLAUDE.md / MCP / hooks / skills / slash commands / permissions 规则都在。传 `[]` 会全断掉。
- **`permissionMode` / `allowDangerouslySkipPermissions` 不传**。**实测**:本机
  `~/.claude/settings.json` 设 `bypassPermissions` 时,不传任何东西 `canUseTool` 就根本不会被调用
  ——SDK 自己完整读取并应用本机权限配置,**不需要我们代劳**。
  曾经有个 `claude-settings.ts` 自己解析并显式传回,还发明了一条"project 层只能收紧不能提权"的规则
  ——那是**替这台机器做决定**,本机 claude 并没有这条。已整体删除。
- **`allowedTools` 不传**。这个名字有坑：它**不是限制**,而是"在 `canUseTool` 之前直接放行整个工具",
  还会盖掉设置文件里的 deny 规则 (SDK 会打 `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` 警告)。
  曾经写死一个只读白名单，以为是收紧，实际是**擅自放宽并覆盖用户配置**。
- **`systemPrompt` 必须显式传 `{ type: 'preset', preset: 'claude_code' }`**。
  这是唯一一个"必须传"的——省略它**不等于** CLI 的提示词,实测少约 3.6k token(23590 vs 27164),
  差的那部分包含让 agent 记笔记、用 memory、守项目约定的指引。文档没写默认值，以实测为准。

于是:本地会在终端问的，远程把同一个问题送到手机;本地 `bypassPermissions` 不问的，远程也不问;
本机有 deny 规则的，远程照样拒。auto-memory 由设置里的 `autoMemoryEnabled` 控制,
设置是共用的,agents 不需要为它做任何事。

**agents 唯一多做的是"批准的传输"**:询问出现在手机上而不是你够不着的终端。
30 分钟无人应答按拒绝处理(否则会话被永久挂住)——这是仅有的一条 agents 自己的策略,
它只会更保守,不会放宽。

### 派活参数 vs 配置(2026-08-03 加 provider profile 时定的界)

上面四个之外还有两个选项**可能**出现:`env` 和 `model`。它们只在派活时指定了 provider profile
才会传,**不指定就一个字节都不多**(单测两边都钉死了)。为什么它们和上面三个禁传项不同:

|                | 禁传的三个 (`settingSources`/`permissionMode`/`allowedTools`) | `env` / `model`                             |
| -------------- | ------------------------------------------------------------- | ------------------------------------------- |
| 是什么         | 这台机器已经拥有的**配置**                                     | 一次调用的**派活参数**,同 `cwd`、`prompt`   |
| 本机能否单次改 | ❌ 只有全局配置文件                                            | ✅ `ANTHROPIC_BASE_URL=… claude`、`/model`  |
| agents 传了 =  | 替用户做决定、悄悄覆盖用户配置                                 | **保持**"远程 = 本机",因为本机就是这么用的 |

判据只有一条:**本机自己能不能只为这一次调用改掉它**。能,才可以做成派活参数;
不能,那就是配置,agents 不许碰。**新加选项前先过这一关**,别拿 `env`/`model` 当先例。

profile 的定义(base URL、密钥、模型)在设备的 `~/.config/agents/config.json`,见 `cli/src/profiles.ts`。
**密钥不上线**:协议只带 profile 的名字,中转只存名字,网页只显示标签。
**未知的 profile 名直接报错**,不回落到本机默认——静默换 provider = 你以为在用便宜的那个,
其实在烧订阅(或者反过来),而这种错要到账单上才发现。

三条**实测**结论(2026-08-03,对 DeepSeek 的 Anthropic 兼容端点):

1. **必须用 `ANTHROPIC_AUTH_TOKEN`,不能用 `ANTHROPIC_API_KEY`**。机器登录了 Claude 订阅时,
   裸的 API key 会被忽略(它需要交互式批准),SDK 转而把**订阅的 OAuth 凭据**发给第三方端点,
   对面回 401——而报错里显示的 key 尾号不是你配的那个,这是唯一的线索。
2. **profile 会话不报花费**。SDK 按"请求时用的模型名"查 Anthropic 价目表,不知道是谁应答的:
   实测一句 PONG 报 $0.1466,实际约 $0.013,**差一个数量级**;`modelUsage` 的 key 还是
   `claude-opus-4-8`,而真正干活的是 `deepseek-v4-pro`。所以 `costIsReal` 为假时整个 costUsd 不发——
   **错的数字会被采信,缺的数字会被追问**。token 数是准的,照常上报。
3. **模型名要写 Claude 的名字**。端点按 Claude 名映射(opus→v4-pro、sonnet/haiku→v4-flash),
   **认不出的名字静默落到 flash**——写 `deepseek-chat` 会以为在用 pro,实际是 flash。

## 安全红线

- 仓库零密钥：`.env`/`*.local.*`/`.dev.vars`/`.agents-key.local`/`wrangler.local.jsonc` 全在 gitignore。
- 个人部署信息 (域名、账号) 一律走 `*.local.*`，不进版本库——这是 MIT 开源项目，fork 的人要能直接用。
- 权限**完全跟随设备本机的 claude 配置**，远程不额外收紧也不额外放宽 (见上面「远程 = 本机」)。
  想让远程更保守，去改 `~/.claude/settings.json`。**不要在 agents 里再加一处权限配置**——
  加过两次(`allowedTools` 白名单、`permissionMode` 覆盖),两次都变成了"悄悄覆盖用户配置",已删。
- 它能让远端 agent 在你机器上跑命令改文件，按对待 SSH 暴露的谨慎程度部署。见 SECURITY.md。

## 测试与联调

- `pnpm test`(仓库根) 跑全部 117 项：
  - `apps/relay-cf`(80 项，`@cloudflare/vitest-pool-workers` 在**真实 workerd** 里跑)——
    鉴权矩阵、登录限流、DO 存储 (历史字节预算/事件裁剪/掉线宽限期/派活路由)、slash 补全过滤、
    设备查询路由 (回包只回发问方、离线立刻回 error)、导出格式 (围栏宽度/CSV 转义)。
    注意 0.20 起是 Vite 插件 `cloudflareTest()`,不再有 `defineWorkersConfig`。
  - `apps/cli`(37 项，vitest + node)——会话轮次编排/停止恢复/权限超时、
    transcript 索引与分块导出 (路径穿越必须被拒、UTF-8 跨块还原)、token 按天×模型分桶、
    **`query()` 只传四个选项**(用 `Object.keys` 全等断言,多传一个就红)。
- **改了鉴权、限流、权限解析、会话生命周期，必须跑一遍**——这几处失效时都是**静默的**
  (页面空白、状态卡住、限流形同虚设),线上不会报错给你看。
- 写测试时两条硬约束 (都被真实挂过):测试不能依赖 `.dev.vars` 或本机
  `~/.claude/settings.json`(CLI 侧测试要隔离 `process.env.HOME`);同一测试文件内
  DO 存储是共享的，涉及计数/累积的用例要在 `beforeEach` 里清表。
- 本地起中转：`pnpm --filter @agents/relay-cf dev`(密钥在 `.dev.vars`)；网页热更新：`pnpm --filter @agents/relay-cf dev:web`。
- 部署 + 浏览器验证：`pnpm --filter @agents/relay-cf run deploy`，之后用 chrome-devtools MCP 打开真实站点核对。
- 残留进程：CLI 是 `node src/index.ts`，`pkill -f "src/index.ts"`；launchd 服务用
  `launchctl bootout gui/$(id -u)/com.chaxus.agents`；日志在 `~/Library/Logs/agents.log`。
- **launchd 两个硬教训**：plist 里不能用 `npx`(stdin 是 /dev/null，一遇询问就永久卡死，
  症状是"连上了但收不到任务")，要写 node 绝对路径直接跑 TS；日志必须经 `tee` 管道
  (Node 对文件是块缓冲，直写 StandardOutPath 会一直是空的)。
