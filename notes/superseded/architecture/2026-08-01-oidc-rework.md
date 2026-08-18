# 2026-08-01 · OIDC 返工落地（P2b）+ 补回归测试

Status: superseded — Rust 中转连同这次 OIDC 返工一起被 [转向 CF](../../implemented/architecture/2026-08-02-pivot-to-cloudflare.md) 取代；保留的是「文档比代码乐观」这一类教训。

> 把 2026-08-01-deployment-and-idp 定下的决策真正写进代码：中转从「自签 HS256 + 管理员密码」改成「验外部 OIDC」，
> 网页补上 PKCE 登录，并把此前只做过一次性手工验证的鉴权/隔离固化成 `cargo test`。

## 1. 起因：实现落后于决策一整代

盘点时发现三层脱节，且**文档比代码更乐观**：

- 代码停在 2026-08-01-auth-cross-origin（HS256 自签 + `/auth/admin-login` + bcrypt），而 2026-08-01-deployment-and-idp 已判它作废。
- 网页**根本没有任何身份实现**——`relay.ts` 连 `?role=web` 不带 token，`/me` 是硬编码相对路径。
  一旦中转不设 `TETHER_DEV_USER`，网页必然 401。生产端到端**跑不通**。
  （`docs/deployment-progress.md` 当时写的"web 已改 `?token=`/Bearer"只有 `/me` 那一半是真的。）
- 零测试。"P2a 鉴权 13/13 通过"是一次性手工验证，没留在仓库 → 这次返工没有回归网。

**教训**：状态表里"✅"要写清是"决策做完"还是"代码写完"。这两件事在本项目差了整整一个版本。

## 2. 中转：资源服务器化

- **新增 `src/oidc.rs`**：RS256 + JWKS 缓存 + `iss`/`aud`/`exp` 校验。
  - 启动拉一次 JWKS 缓存住 → 终端热路径不碰 IdP（2026-08-01-deployment-and-idp §5 的设计落地）。
  - 未知 `kid`（IdP 轮换密钥）才回源刷新，**带 60s 冷却**——否则伪造 kid 就能把 IdP 打爆。
  - `OIDC_JWKS_URL` 不设则走 `.well-known/openid-configuration` 发现；发现失败退回约定路径，
    进程照常起（拉不到 key 时验签一律失败，**不会误放行**）。
  - 设了 `OIDC_ISSUER` 却不设 `OIDC_AUDIENCE` → 直接退出。少了 `aud`，同一个 IdP 签给**别家应用**
    的 token 就能进 agents。
- **删掉**：`src/jwt.rs`（HS256 自签）、`/auth/admin-login`、bcrypt 依赖、`users.role`/`pw_hash` 列。
- **归属键 `email` → `sub`**（IdP 的稳定用户 id）。`email` 降级为展示用 `label`，不参与任何判断
  ——OIDC 的 access token 里本来就不保证有 email。
- **白名单表删掉**：谁能进由 IdP 决定，中转首次登录 TOFU 建档，只管 `MAX_USERS` 配额。
- **管理员 = `ADMIN_SUBS` 允许名单**（Dex 不像 Logto 有 role，标准 access token 里也没有角色字段），
  外加 break-glass 的 `X-Admin-Token`。
- **设备自助**：`GET/POST /devices`、`DELETE /devices/{id}`，登录用户自己建/吊销令牌，不用找管理员。
- **`run()` 拆成 `Config` + `build_router()`**：配置从显式结构体来而非进程环境变量，测试才能并行。
  顺带加了 `src/lib.rs`（否则 `tests/` 里 import 不到二进制 crate）。

## 3. 网页：PKCE 登录

- **新增 `lib/auth.ts`**：Authorization Code + PKCE，public client 无 secret，~200 行手写。
  没拉 oidc-client-ts —— 只需要一个 IdP、一条 flow，库的 90%（silent renew iframe、多 provider、
  session monitor）都用不到。
- **⚠️ 用 `id_token` 而不是 `access_token` 当调中转的凭据**。理由：id_token 在 OIDC 规范里**必然**是
  JWT 且 `aud` = client id，任何标准 IdP 一致；access_token 的格式是**厂商自定**（可能不透明），
  那样中转就没法本地验签，"IdP 不在热路径"这条设计直接塌掉。
  代价是语义上略偏（id_token 本是给客户端的身份证明），单应用场景可接受。
- **不存 refresh token**：public client 存 refresh token 收益不抵风险，过期就重新登录。
- `config.ts` 改成跨域模型（`relayWs` / `relayHttp` 分开；三个 `VITE_` 变量留空 = 走 vite 代理的本地开发）。
- 网页里加了「我的设备」：自助生成/吊销设备令牌，明文只显示一次。

## 4. 回归测试（23 项，`cargo test`）

`tests/` 自带 mock IdP（axum 起个发 JWKS 的小服务）+ `tests/fixtures/` 里的测试专用 RSA 密钥
（**故意提交进仓库**，仅测试用）。

- `auth.rs`（11）：合法通过 / 无 token / 垃圾 token / **别的私钥签但冒用合法 kid** /
  **算法混淆（拿 RSA 公钥当 HMAC 密钥签 HS256）** / 过期 / 错 aud / 错 iss / 未知 kid / dev 旁路。
- `isolation.rs`（12）：设备自助全链路、未知设备令牌、吊销即失效、**不能删别人的设备**、
  设备列表隔离、**不能对别人的设备开 pty**、**不能拿别人的 sid 注入输入**、
  每人设备配额、用户配额（只挡新用户）、并发槽按用户计、admin 门禁、删用户连带作废设备令牌。

隔离用例都**双向断言**：不光断言发起方收到拒绝，还断言 agent 侧**根本没收到**那条消息。
只断言前者的话，"先转发了再回个错误"这种 bug 照样能过。

## 5. 踩坑

- **`jsonwebtoken` 的 `Validation` 默认 `leeway = 60` 秒**。第一版"过期即拒"的测试用 `exp = now - 60`，
  正好卡在容差里 → **测试红了才发现**。这正是要写测试的理由：容差是合理的（IdP 与中转不同机器，
  不给容差会让边界 token 随机失败），但它**必须是显式选择**，不是库默认值撞进来的。
  现在 `oidc.rs` 里明写 `v.leeway = 60` 并注释了为什么。
- **二进制从 ~900KB 涨到 ~4.3MB**：reqwest + rustls 的代价（要 HTTPS 拉 JWKS）。选 `rustls-tls`
  的 webpki-roots 而非 native-roots，保住"静态二进制、无系统依赖"这条。体积换的是标准 OIDC 兼容。
- **`apps/web/.env` 里躺着一枚旧的 `VITE_RELAY_TOKEN` + 真实域名**。该变量早已无人读取（旧单租户
  设计的残留），但 `VITE_` 前缀意味着**一旦被引用就会被打进前端 bundle**。已清掉。
  → 删设计时，把对应的 env 变量一起删干净，别留在 `.env` 里等人踩。

## 6. 下一步

- 部署侧接着 `docs/deployment-progress.md` 走：起 Dex → 编 linux 二进制 → systemd → 切橙云。
- Dex 的 staticClient 要配成 **public**（无 secret）+ 允许 PKCE，`redirectURIs` 填网页自己的地址；
  `OIDC_AUDIENCE` = 那个 client id。
- 网页的管理员控制台（用户/设备/在线槽总览）还没做——`/admin/*` 接口已经在了。
