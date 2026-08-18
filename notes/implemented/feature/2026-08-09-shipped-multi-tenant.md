# 2026-08-09 · 多租户端到端跑通并部署：一天的记录

Status: implemented

> 本篇是当天的收尾记录——[GitHub 登录与 CLI 配对](./2026-08-09-github-login-cli-pairing.md) 和 [多租户（CF 栈）](../architecture/2026-08-03-multi-tenant-cf.md) 记的是设计和过程，这篇记的是"最后到底跑通了没有,跑通的证据是什么,踩了哪些坑"。**域名和账号 id 已换成占位符**（`agents.example.com` / `auth.example.com` / `gh:<id>`）——写的时候仓库是私有的、原样记了真值，2026-08-18 洗掉。真值只留在 gitignore 的 `wrangler.local.jsonc` 里，那是它该待的地方。

## 0. 一句话

早上这个仓库还只有"共享密钥登录"一种身份，被发现"目录名还叫 tether""GitHub 登录只有设计没有代码"。当天之内：身份服务从零建到部署、agents 后端接入验证、注册上限/账号注销/隔离测试全部落地、网页批准页和登录按钮补齐、CLI `agents login` 命令写完——用户用自己真实的 GitHub 账号（`gh:<id>`）登录、给这台 Mac 配对、验证 `/api/devices` 能看到它，全链路跑通。

## 1. 部署了什么，在哪

| 服务     | 域名                 | 仓库                           | 状态                                                    |
| -------- | -------------------- | ------------------------------ | ------------------------------------------------------- |
| 中转     | `agents.example.com` | `chaxus/agents`（private）     | 生产运行中，`AUTH_PUBLIC_KEY`/`AUTH_SERVICE_URL` 已配置 |
| 身份服务 | `auth.example.com`   | `chaxus/auth`（private，新建） | 生产运行中，GitHub OAuth App "chaxus auth" 已接好       |

两边都是自定义域名（不是 `*.workers.dev`），`workers_dev` 都关掉了，WAF/限流规则对自定义域名才生效。

## 2. 密钥怎么落地的

- `chaxus/auth` 的 `wrangler secret`：`GITHUB_CLIENT_SECRET`、`SESSION_PRIVATE_KEY`（Ed25519 私钥，`bin/generate-keys.mjs` 生成，**跟本机 `.dev.vars` 里测试用的那对不是同一对**，故意分开）
- `agents.example.com` 的 `wrangler.local.jsonc` vars：`AUTH_PUBLIC_KEY`（对应上面私钥的公钥）、`AUTH_SERVICE_URL=https://auth.example.com`
- GitHub OAuth App 的 client secret 早先在讨论阶段贴过一次明文在对话里，当时就提醒过要注意；实际存的时候直接走 `wrangler secret put`，没有落进任何文件或仓库

## 3. 端到端验证怎么做的（不是"应该能跑"，是真的跑了）

1. `curl` 直接测 `auth.example.com/start`：拒绝空 `return_to`、拒绝跨域 `return_to`、合法请求正确 302 到 GitHub 且 `redirect_uri` 精确匹配
2. 起独立的 headless Chrome（**不是**复用用户自己开着的那个，用 `--user-data-dir` 隔离）+ 原始 CDP，注入 HttpOnly session cookie、截图验证 `/link` 批准页三种状态（待批准/已批准/表单）、验证登录页的 GitHub 按钮渲染正确且点击后跳转链路完全正确
3. 本机起 `wrangler dev`，用真实编译的 CLI（`agents login`）跑通"起配对码→网页批准→轮询拿 token→写 config→`agents status` 认得→`agents run` 真的连上"整条链路（先用本机 owner 会话模拟批准，验证机制）
4. **最后用生产环境 + 用户真实 GitHub 账号跑了一遍**：`agents login` 指向 `agents.example.com`，用户在手机/浏览器里用自己的 GitHub 账号点击批准，CLI 收到 token，`gh:<id>` 写进了 `~/.config/agents/config.json`
5. 重启 launchd 服务（`launchctl kickstart -k`），日志确认用新 token 重新连接成功
6. 用生产环境的 Ed25519 私钥（这轮会话里生成、已经 `wrangler secret put` 过的那一对）现场 mint 一个 `gh:<id>` 的 session，直接 `curl /api/devices`，返回里看到这台 Mac（`name: "macbook"`，`lastSeen` 是几秒前）

第 6 步是最终确认：不是"代码看起来对"，是**用生产密钥验证了生产数据**。

## 4. 踩过的坑

**GitHub OAuth App 配置错误**：授权时 GitHub 报 "redirect_uri is not associated with this application"。排查顺序是对的——先 `curl` 直接看 `/start` 实际发出去的 `redirect_uri`，跟预期逐字符比对，确认代码没问题；然后才让用户去 GitHub App 后台核对 Authorization callback URL。**结论：配置在 GitHub 那边没存对，不是代码问题**，用户自己去后台改正确后立刻解决。这条经验：遇到第三方 OAuth 报错，先用最小复现（curl 看真实发出去的值）把"我这边"和"对方那边"切开，别一上来就怀疑代码。

**`crypto.subtle.verify` 对畸形 Ed25519 签名抛异常，不是返回 false**：这是这次最有价值的一个 bug——不是审查代码看出来的，是**专门写了"用错误长度的伪造签名去验证"这个测试用例才炸出来的**。HMAC 那种手写 `sign` 再逐字节比较的方式天然不会有这个问题，只有直接调用非对称的 `verify` 原语才会撞上。两个仓库（`agents` 的 `auth.ts`、`auth` 的 `session.ts`）都补了 `try/catch`，都补了回归测试。**教训**：涉及签名验证的代码，测试用例必须包含"随便造一个长度不对/格式错误的签名"，不能只测"合法签名"和"篡改载荷"两种。

**部署瞬时报错不是 bug**：`wrangler secret put` 和 `wrangler deploy` 之后几秒内，请求偶尔会撞见版本切换中的瞬时 500/404（两个仓库都遇到过）。多试几次确认是不是稳定复现，再判断是不是真的代码问题——这次两次都是"过几秒就好了"。

## 5. 用户的几个决定，记下来避免以后又讨论一遍

- **不做白名单/邀请码**，只设注册上限（默认 20）——按用户 2026-08-09 的明确选择，简化了原计划里"邀请制"那一层
- **npm 包先不发布**，等端到端跑通验证过再发——"都没跑通发布了也没有用"，用户原话
- **数据存储告知用点击确认弹窗，不是独立隐私政策页**——用户认为"数据都在自己控制范围内，弹窗如实写清楚就够了"；已经如实核对过：内容确实存在服务器（Hub DO），按账号隔离，不是纯本地
- **数据丢了就算了，不做备份**——用户明确接受这个风险，没有额外要求做灾备

## 6. 现在真实卡着的（跟 §13 阻断清单对应）

- 网页设置页（账号/设备管理界面）没做，设备管理目前只能靠 API
- 预览按账户限流没做
- 付费计划、会话保留 GC、Turnstile、审计日志、监控——一个没动
- 仓库仍是 private，落地页 GitHub 链接还是 404
- npm 包仍未发布

## 7. 同一天后来又加了：Google 作为第二个登录方式

身份服务这边设计得足够干净，加第二个 provider 基本是照抄 `github.ts` 的形状——但有两处真实差异，照抄错了会在生产才炸：

- Google 的 token 端点要 `application/x-www-form-urlencoded`，GitHub 是 JSON——两家不一样，不是选择
- Google 的稳定用户 id 叫 `sub`，不叫 `id`；只请求 `openid` scope 就够，不用 `email`/`profile`
- **Google 走独立的 `/callback/google`，不复用 `/callback`**——GitHub 那条路径已经在生产跑着，改动它会连累已经工作的东西；新 provider 各自开路径，`/start?provider=` 决定去哪
- userId 按 provider 加前缀（`gh:<id>` / `google:<sub>`），**不做跨 provider 账号合并**——同一个人用两种方式登录就是两个独立账号，合并需要邮箱验证等复杂度，现在不需要

Session 签名/验证这一层完全没改——设计之初就是 provider 无关的（只签一个 userId 字符串），这正是"身份服务只管签发、消费方只管验证"这个分层的价值：加一个新的身份来源，签名机制不用碰。

同样走了 headless Chrome 实测：点击 agents.example.com 登录页的 "Sign in with Google" 按钮，落到 Google 真实的登录页，`client_id`/`redirect_uri` 都对——如果 Google Cloud Console 那边 redirect URI 配错了，会在这一步直接报错（跟 GitHub 那次一样的报错类型），而不是等用户真的登录完才发现。

Google Cloud Console 那边的操作路径，供以后参考：Google Auth Platform → Audience 选 **External**（Internal 需要 Google Workspace 组织，个人项目用不了）→ Testing 模式，把要用的 Google 邮箱加进测试用户名单（不加会登录不了，无审核也无所谓，邀请制场景本来就不需要面向所有人开放）→ Clients → Create OAuth client ID → Web application → Authorized redirect URI 填 `https://auth.example.com/callback/google`。

## 相关

- [`notes/implemented/feature/2026-08-09-github-login-cli-pairing.md`](./2026-08-09-github-login-cli-pairing.md) — 设计过程
- [`notes/implemented/architecture/2026-08-09-communication-transport.md`](../architecture/2026-08-09-communication-transport.md) — 通信方案对比（WebSocket vs WebRTC）
- [`notes/implemented/architecture/2026-08-03-multi-tenant-cf.md`](../architecture/2026-08-03-multi-tenant-cf.md) — 原始多租户规划，§0.5 路线图表格已更新到当前状态
