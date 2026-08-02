# CLAUDE.md — tether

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

### 当前栈

- `packages/protocol` — 三方线协议类型，**单一事实来源**。`control.ts` 是当前栈用的控制面
  (CliToRelay/RelayToCli/WebToRelayCtl/RelayToWebCtl，会话事件 user/text/tool/permission/decision/status/result)；
  `index.ts` 里的 pty 协议属于上一代。纯 TS 消费，**没有 Rust 镜像**。
- `apps/relay-cf` — **中转**：CF Worker(`src/index.ts` 鉴权 + 路由) + 单实例 Durable Object。
  `src/hub.ts` 只做 WS 路由与扇出;所有 SQL 和容量策略在 `src/storage.ts`。
  鉴权 = 单一共享密钥 `TETHER_KEY`：网页换 HttpOnly cookie，CLI 走 `x-tether-key` 头，常数时间比较。
  `wrangler.jsonc` 只放通用配置 (开源 fork 可直接用)，个人域名放 `wrangler.local.jsonc`(gitignore)，
  `bin/deploy.sh` 先 vite build 再优先用 local 配置。
- `apps/relay-cf/web` — 网页源码 (vite 构建 → `public/`，**产物已 gitignore**)。**两个入口**:
  `index.html` = `/` 的公开介绍页(**零 JS**,给爬虫/AI/慢网络看,全站唯一可被索引的页),
  `app.html` = `/app` 的控制台本体(永远 noindex)。已登录访问 `/` 会 302 到 `/app`,
  旧书签和已装的 PWA 不受影响。分层:
  `store.ts` = 状态 + 动作 + relay 连接;`views/*` 每屏一个纯视图函数、只依赖 store;
  `lib/*` 是无 DOM 依赖的工具。样式按屏拆在 `web/styles/*.css`,`style.css` 只做汇总 import;
  介绍页单独走 `styles/landing.css`(自己 import token 层,因为它不加载 JS)。
  组件用 ranui(builder 的 signal/For/Show,r-button/r-select/r-icon/r-theme-switch/message)。
  **设计口径**:颜色/间距/圆角/阴影/动效**一律用 `--ran-*` token**(Geist,明暗自动),
  唯一的本地尺度(字号 `--text-*`、层级 `--z-*`)定义在 `styles/base.css`,别处不许再造值;
  蓝色只留给链接和焦点环,`--ran-color-primary` 是唯一强调色;状态灯统一用 `.dot` 一个原语。
  i18n 见 `web/lib/i18n.ts`:**英文是基准字典**。
- `apps/cli` — 设备端 CLI：出站连中转、用 Agent SDK 托管会话 (`src/session.ts`)、权限请求转发到网页、
  预览隧道、launchd 常驻服务。配置 `~/.tether.json`。
  命令行门面在 `src/cli.ts`(参数解析 / `help` / `version` / `status`),**它是给脚本和别的 agent 用的接口**:
  退出码 0 成功 / 1 运行失败 / 2 用法或配置错误;`status --json` 输出机器可读快照且**绝不打印密钥**;
  stdin 不是 TTY 且没配置时直接退 2,不再交互提问(launchd 下提问 = 永久卡死)。

### 上一代 (保留不演进)

`apps/relay-rs`(Rust 中转 + OIDC 多租户)、`apps/agent`(ttyd 桥接)、`apps/web`(xterm 终端)。
沉淀资产，勿在其上加新功能；相关约定见 git 历史里的旧版 CLAUDE.md。

## 工程约定

- pnpm monorepo(`packages/**`+`apps/**`)；Rust 中转是独立 Cargo 项目 (pnpm 忽略)。
- TS strict + ESM；oxlint + prettier(单引号、分号、tabWidth 2、printWidth 120、trailingComma all)。
- 跨包用 `@tether/*`；Node 侧 (NodeNext) 相对导入带 `.ts` 后缀。
- **注释、console 输出、面向用户的字符串一律英文**;中文只作为 i18n 的一门语言存在于字典里。
- **先看 ranuts 有没有**再自己写工具函数。已在用:`debounce`、`deferred`/`withTimeout`/
  `withTimeoutFallback`(替代手写的 Promise+setTimeout,它保证清理定时器)、`crc32`。
  ranuts 在 workerd 里可用(已实测),Worker 侧也能 `import from 'ranuts/utils'`。
- **单文件不超过 ~500 行**(测试不受此限);超了按职责拆。
- 网页文案一律写成 `.text(() => t('key'))` 而非 `.text(t('key'))`——后者不随语言切换更新。
- **不要用 `document.getElementById` 取自己创建的元素**:builder 有 `createRef()` + `.ref(holder)`,
  拿到的就是那个 builder 产出的节点,改 id 也不会静默失效。全应用只有挂载点用一次 getElementById。
- 需要挂载后命令式接线的元素 (语音、autosize) 要放在 `display` 切换的常驻层里，
  **不能**用 `Show`(它会卸载 DOM)。

## 安全红线

- 仓库零密钥：`.env`/`*.local.*`/`.dev.vars`/`.tether-key.local`/`wrangler.local.jsonc` 全在 gitignore。
- 个人部署信息 (域名、账号) 一律走 `*.local.*`，不进版本库——这是 MIT 开源项目，fork 的人要能直接用。
- CLI 默认只放行只读工具，写/执行类推到网页等批准；`permissionMode` 不设时**跟随设备本地 claude 配置**。
- 它能让远端 agent 在你机器上跑命令改文件，按对待 SSH 暴露的谨慎程度部署。见 SECURITY.md。

## 测试与联调

- `pnpm test`(仓库根) 跑全部 67 项：
  - `apps/relay-cf`(45 项，`@cloudflare/vitest-pool-workers` 在**真实 workerd** 里跑)——
    鉴权矩阵、登录限流、DO 存储 (历史字节预算/事件裁剪/掉线宽限期/派活路由)、slash 补全过滤。
    注意 0.20 起是 Vite 插件 `cloudflareTest()`,不再有 `defineWorkersConfig`。
  - `apps/cli`(22 项，vitest + node)——权限信任分层、会话轮次编排/停止恢复/权限超时。
- **改了鉴权、限流、权限解析、会话生命周期，必须跑一遍**——这几处失效时都是**静默的**
  (页面空白、状态卡住、限流形同虚设),线上不会报错给你看。
- 写测试时两条硬约束 (都被真实挂过):测试不能依赖 `.dev.vars` 或本机
  `~/.claude/settings.json`(CLI 侧测试要隔离 `process.env.HOME`);同一测试文件内
  DO 存储是共享的，涉及计数/累积的用例要在 `beforeEach` 里清表。
- 本地起中转：`pnpm --filter @tether/relay-cf dev`(密钥在 `.dev.vars`)；网页热更新：`pnpm --filter @tether/relay-cf dev:web`。
- 部署 + 浏览器验证：`pnpm --filter @tether/relay-cf deploy`，之后用 chrome-devtools MCP 打开真实站点核对。
- 残留进程：CLI 是 `node src/index.ts`，`pkill -f "src/index.ts"`；launchd 服务用
  `launchctl bootout gui/$(id -u)/com.tether.agent`；日志在 `~/Library/Logs/tether.log`。
- **launchd 两个硬教训**：plist 里不能用 `npx`(stdin 是 /dev/null，一遇询问就永久卡死，
  症状是"连上了但收不到任务")，要写 node 绝对路径直接跑 TS；日志必须经 `tee` 管道
  (Node 对文件是块缓冲，直写 StandardOutPath 会一直是空的)。

## 上一代中转 (仅在维护旧栈时需要)

`cd apps/relay-rs && cargo test`(`tests/auth.rs` 鉴权矩阵、`tests/isolation.rs` 隔离 + 配额+admin)；
测试自带 mock IdP 和 `tests/fixtures/` 里的**测试专用** RSA 密钥 (故意提交)。
