# 2026-08-01 · 跨域鉴权（P2a 地基）

Status: superseded — HS256 自签 + 管理员密码这套在同日就被 [OIDC 返工](./2026-08-01-oidc-rework.md) 判废，整条 VPS 拓扑随后被 [转向 CF](../../implemented/architecture/2026-08-02-pivot-to-cloudflare.md) 取代。

> 关键改变：拓扑从"同源"改回**跨域**——网页 `term.example.com`（静态），接口+WS 在 **AWS**（另一 host）。同源那套（CF Access 注入头 + vite 代理）在真实部署不成立。

## 决策

- **身份不能再靠 CF Access 注入头**（那要求同源经过 Access）。改用跨域 SPA+API 标准做法：**网页登录 → 后端签发我们自己的 JWT → 浏览器存着 → 连 WS 用 `?token=`（浏览器给 WebSocket 设不了 header）、调 API 用 `Authorization: Bearer`** → 中转 HS256 验签得邮箱+角色。中转加 **CORS** 放行 `term.example.com`（用 Bearer 非 cookie，故不需 allow_credentials）。
- **两条登录路径**（各司其职）：
  - **管理员**：`ADMIN_EMAIL`+`ADMIN_PASSWORD` 写 env，DB 初始化时 **bcrypt 种入**（`role=admin`，幂等）。`POST /auth/admin-login` 密码换 JWT。不依赖外部、可完全自测，也是 break-glass。
  - **普通用户**：OAuth（Google/GitHub）→ 邮箱比对白名单 → 签 `role=user` JWT。**下一步（需接 OAuth 凭据）**。
- **角色门禁**：`role=admin` 的 JWT（或 `ADMIN_TOKEN` break-glass）才能进 `/admin/*`；控制台是 admin 专属。白名单上限只数非 admin 用户。

## 落地

- `src/jwt.rs`：HS256 签发/验签（`jsonwebtoken`），Claims=`{sub 邮箱, role, exp}`。
- `src/db.rs`：`users` 加 `role`/`pw_hash` 列（+ 兼容旧库的 ALTER）；`seed_admin`（bcrypt）、`role_of`、`pw_hash_of`；`add_user`/`user_count` 上限口径改为非 admin；`list_users` 带角色。
- `src/mt.rs`：`identity()` 从 JWT 解 (邮箱,角色)（`dev_user` 覆盖时角色查库）；`bearer()` 取 Authorization；`/auth/admin-login`；`check_admin` 认 admin-JWT 或 X-Admin-Token；`/me` 带 role；`CorsLayer`（`WEB_ORIGIN` 指定源，否则任意）。新环境变量 `JWT_SECRET`(必填)/`WEB_ORIGIN`/`ADMIN_EMAIL`/`ADMIN_PASSWORD`；`ADMIN_TOKEN` 降级为可选。
- `dev.sh`：补 `JWT_SECRET`（随机）+ 本地管理员账户 `admin@agents.local`/`devpass`。

## 验证（13/13）

管理员密码登录换 JWT；错密码 401；admin-JWT(Bearer) 列用户带角色、管理员自身 role=admin；普通用户 JWT 越权 401；建设备发一次性令牌；隔离（a 看得到连得上、b 看不到、b 连 a 被拒）；**伪造签名 JWT 握手被拒**；`/me`(Bearer) 返回身份+角色+白名单；**CORS 放行 term.example.com**。

## 踩坑 / 注意

- **浏览器 WebSocket 设不了自定义 header** → JWT 必须走 `?token=` 查询串（API 才用 Bearer）。
- `bcrypt` 给低熵密码用（管理员密码）；设备令牌是高熵随机串仍用 SHA-256（两者别混）。
- `Validation::default()` 默认校验 `exp` 且限 HS256——签发时必须带 `exp`。
- CORS 用 Bearer 不用 cookie → `allow_origin(Any)+allow_headers(Any)` 安全；若将来改 cookie 就不能配 `Any`+credentials。

## 下一步（P2b）

- **OAuth 用户登录**：`/auth/login?provider=google|github` + `/auth/callback`（`reqwest` 换 code、取邮箱、比对白名单、签 JWT、redirect 回 `WEB_ORIGIN/#token=`）。需你的 OAuth 应用 client id/secret + 回调 URI。
- **管理员控制台页面**（web）：登录页 + 用户/设备/在线槽管理 + 一键吊销/掐会话。
- **web 登录态**：存 JWT（localStorage）、过期重登、连 WS/调 API 带上。
