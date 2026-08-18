# 2026-08-09 · GitHub 登录如何跟 CLI 配对：方案讨论

Status: implemented

> 本篇记方案与取舍；`agents login`、配对页与账号层已落地并部署，验证证据见 [2026-08-09 — 多租户端到端跑通并部署](./2026-08-09-shipped-multi-tenant.md)。
> 前置阅读：[2026-08-03 — 多租户（CF 栈）规划](../architecture/2026-08-03-multi-tenant-cf.md) §3.3（配对协议本身）、§7（fork 一条命令部署的约束）。

## 0. 一句话

**GitHub OAuth 只回答"你是谁"，配对流程（已经设计并写完代码）回答"这台机器归谁"——CLI 从头到尾不碰 GitHub。**
这两条链路互不依赖，登录方式换成别的 IdP 也不影响配对协议一个字。

## 1. 为什么不是"CLI 直接拿 GitHub 登录信息"

最初的问题是"本地 CLI 能不能直接打开浏览器，拿用户在网页上的 GitHub 登录信息"——回答是：**不应该这样设计**，理由不是技术做不到，是没必要让 CLI 碰原始身份凭据：

- GitHub 的 access token 只应该活在服务器和 GitHub 之间。CLI 需要的不是"你是谁"，是"我这台设备能不能连"——那是一个独立的、可单独吊销的 `deviceToken`，跟 GitHub 登录态不是一回事。
- 配对协议（RFC 8628 device authorization grant）已经把"设备怎么绑定到一个已登录的账号"这件事设计完了，见 §3.3。GitHub 登录只是给这个协议提供 `userId` 的其中一种方式，换成别的登录方式（比如以后加 Google）配对协议不用动。

## 2. Web 端 OAuth 怎么接

两个新路由，复用已经写好的存储和 session 原语：

```
GET /auth/start
  → 生成随机 state，塞进短命 HttpOnly cookie（防 CSRF，auth.ts 现在没有这段，需要新加）
  → 302 到 GitHub 授权页，scope 留空或最小

GET /auth/callback?code=&state=
  → 校验 state 跟 cookie 一致，不一致 400
  → 拿 code 换 access_token，再拿 access_token 换 {id, login}
  → userId = `gh:<id>`（数字 id，不是 PII，跟 §3.2 定的规则一致）
  → accounts.upsertUser(env, userId, handle=login)   ← 已现成
  → mintSession(secret, userId) 签发 cookie           ← auth.ts 已现成
  → 302 到控制台
```

**需要新写的只有**：跳转 GitHub、换 token、查用户信息、state 校验——标准 OAuth 客户端代码。存储层（`Directory.upsertUser`/`.user`）和 session 签发（`auth.ts` 的 `mintSession`/`readSession`）在多租户 P0/P1 的代码里已经做完，OAuth 只是给它们的调用方多加一条路径。

### 呼应"fork 一条命令部署"（§7 已定案，这里重申）

强制所有人配 GitHub OAuth App 会破坏这条硬约束，所以设计是开关式的：

```
只配 AGENTS_KEY（默认）        → 单租户，OAuth 路由 404，现有行为不变
配了 GITHUB_CLIENT_ID/SECRET  → 多租户模式打开，密钥登录关闭
两个都配                        → 多租户 + owner 仍可用密钥直接进
```

### 2.1 同日修正：身份服务不归 agents 自己持有，是跨项目共享的

上面 §2 写完当天就发现前提错了：实际注册的 GitHub OAuth App **不挂在 agents 自己的域名下**，而是挂在一个独立的身份服务子域——这个子域以后要给同一父域下的其他子域（文档站、工具站等）共用一套登录，不是 agents 专属。

带来两处要改：

1. **`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` 不属于 agents 的 Worker**。这两个值只应该配在身份服务自己的部署里，agents 完全不接触 GitHub。agents 的 `/auth/start` 改成跳到身份服务的登录入口，而不是直接跳 GitHub 授权页；`/auth/callback` 那一段"拿 code 换 token、查用户信息"的逻辑整个搬到身份服务那边，agents 不再需要。
2. **agents 需要的是"怎么确认身份服务说的是真的"，而不是"怎么跟 GitHub 对话"**。这是一个新问题，本篇之前没考虑到。

**跨子域怎么传登录态——因为都在同一父域下，有条比标准跨域 SSO 简单的路**：

标准跨域 SSO（不同顶级域之间）通常要走"重定向带一次性 token 回来"，因为 cookie 天生按域隔离。但这里身份服务和 agents 是**同一父域的不同子域**，可以直接让身份服务签发一个 `Domain=.<父域>` 的 cookie——所有子域原生都能读到，不需要那套重定向传递的复杂度。

代价是签名信任要从"agents 自己签自己验"（现在 `auth.ts` 的做法）变成"身份服务签，agents 验"：

- 简单版：身份服务和各消费方子域共享同一份 HMAC 签名密钥——实现最快，但泄露一处等于全家桶一起沦陷，密钥分发也变成一个要管理的东西。
- 更稳的版本：身份服务用非对称签名（如 Ed25519）签发 session，各消费方只保管公钥、只能验证不能伪造——单个子域出问题不会连累身份服务或其他子域。**新加一个消费方子域，只需要分发一把公钥，不需要传递任何机密**，这条对"以后要给别的子域接入"这个目标更重要。

**结论**：`agents` 项目本身此后不该保管 GitHub client secret——那是身份服务项目的资产，还没开始建，属于独立的一个立项，细节该记在它自己的仓库里，这里只记跟 agents 集成有关的部分：agents 要做的是"验证身份服务发来的 session"，不是"对接 GitHub"。§2 里"两个新路由"那段描述的还是"agents 自己接 GitHub"的旧前提，等身份服务那边的协议定下来（尤其是签名机制选简单版还是非对称版）之后要重写。

## 3. CLI 侧怎么把体验做顺：两个方案

| | 方案 B（推荐） | 方案 A |
| --- | --- | --- |
| 做法 | CLI 自动打开浏览器到 `/link?code=...`（码预填），照旧轮询等批准 | CLI 起一个只监听 `127.0.0.1:<随机端口>` 的临时 HTTP 服务，浏览器登录完直接重定向回本机端口，CLI 收 token，不用轮询 |
| 架构改动 | 零——CLI 依旧只有出站连接 | 新增一个仅回环监听的本地服务器 |
| 复用现有代码 | 全部：配对码生成、批准页（设备名/IP/地理位置防钓鱼展示）、`decidePairing`/`claimPairing` | 部分：批准页要改造成直接回传而不是等轮询 |
| 无浏览器环境（SSH / launchd） | 打不开浏览器就退回打印 URL + 码，即计划里已有的 `--no-browser` 分支 | 需要额外设计降级路径 |
| 先例 | — | `wrangler login`、`gh auth login -w` 用的就是这个模式 |
| 跟 README 安全表述的关系 | 完全一致（"outbound only, no inbound port"字面成立） | **技术上开了本地监听端口**——只在回环地址、外网访问不到，风险跟公网开端口不是一个量级，但跟"no inbound port"这句话字面不完全一致，若采用需要在文档里把"回环端口"和"公网端口"分开说清楚，否则显得自相矛盾 |

**结论**：先做方案 B。已经设计好的配对协议本身就是完整答案，缺的只是"CLI 自动打开浏览器 + 预填码"这一个小功能，不需要新架构，也不会让"零监听端口"这条安全卖点出现例外。方案 A 留作后续——如果"等批准的几秒轮询"真的成为用户抱怨的点，再评估要不要接受回环端口这个例外。

## 4. 现状代码基础

| 部分 | 状态 |
| --- | --- |
| 账号存储（`Directory.upsertUser`/`.user`） | ✅ 已写完（2026-08-04 前后，未提交） |
| 配对协议（短码、设备 token、吊销） | ✅ 已写完，测试 125/125 通过（未提交） |
| session 签发/校验（`auth.ts`） | ✅ 已写完，目前只签发 `OWNER` 这一个身份 |
| `/auth/start`（跳到身份服务） | ❌ 未写，且 §2 原稿的"直接跳 GitHub"版本已作废，见 §2.1 |
| agents 侧验证身份服务签发的 session | ❌ 未写，签名机制（共享密钥 vs 非对称）未定 |
| CLI 自动打开浏览器 + 预填码（方案 B） | ❌ 未写 |
| 隔离矩阵测试（A 拿不到 B 的数据） | ❌ 未写，需要真实存在两个账号才能测 |
| 身份服务本身 | ❌ 未开始建，是独立于 agents 的新项目；GitHub OAuth App 已注册（client id/secret 已拿到，secret 未落盘到任何仓库） |

## 5. 下一步

方案定了（B 优先），但还在"讨论/规划"阶段，且现在多了一个前置依赖：**身份服务这个独立项目要先立项**（agents 不该抢先把它的逻辑写进自己仓库）。README 目前的产品定位仍是"single-user product，no OIDC，on purpose"，跟本篇及 [多租户规划](../architecture/2026-08-03-multi-tenant-cf.md) 的方向不一致——这个矛盾还没解决，要不要真的往多租户走本身仍待拍板，拍板前不动手实现。
