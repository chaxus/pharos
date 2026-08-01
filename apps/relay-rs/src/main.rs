//! tether 中转（Rust）—— 一个网页 ↔ 中转 ↔ 多台设备 agent。
//!
//! 多租户：外部 OIDC 身份 + per-device 令牌 + 按 `sub` 隔离路由 + 并发槽（用完即放）。
//! 设备主动出站注册（穿透 NAT）；网页按设备开终端会话 (sid)，中转按 deviceId/sid 双向路由。
//! 内存态路由 + SQLite 持久归属，单进程，无 GC → 稳定微秒级转发。核心逻辑见 src/mt.rs / src/db.rs。
//!
//! 环境变量：
//!   TETHER_DB             必填，SQLite 文件路径（首次自动建表）
//!   OIDC_ISSUER           生产必填，外部 IdP 的 issuer（如 https://auth.example.com）
//!   OIDC_AUDIENCE         设了 issuer 就必填，本应用的 client id（防别家应用的 token 混进来）
//!   OIDC_JWKS_URL         可选，不设则走 {issuer}/.well-known/openid-configuration 发现
//!   ADMIN_SUBS            可选，管理员 sub 允许名单（逗号分隔）
//!   ADMIN_TOKEN           可选 break-glass，X-Admin-Token 直接过 admin 门禁
//!   TETHER_DEV_USER       仅本地开发：设了就跳过验签、把所有请求当成该 sub
//!   WEB_ORIGIN            可选，CORS 放行的网页源（如 https://term.example.com）；不设=放行任意源
//!   PORT                  默认 8787
//!   BIND                  默认 0.0.0.0；生产在反代后可绑 127.0.0.1
//!   MAX_USERS / MAX_CONCURRENT / MAX_DEVICES_PER_USER   默认各 20
//!
//! 鉴权：中转 = **资源服务器**，只验 token 不签 token。外部 IdP 签发 JWT →
//!   浏览器带着它（WS 用 `?token=`、HTTP API 用 `Authorization: Bearer`）→
//!   中转本地 RS256 验签（JWKS 缓存，热路径不碰 IdP）→ 身份 = `sub`。
//! 协议镜像 packages/protocol（TS 侧是单一事实来源，改协议两边同步）。

use tether_relay::mt;

#[tokio::main]
async fn main() {
    let port: u16 = std::env::var("PORT").ok().and_then(|s| s.parse().ok()).unwrap_or(8787);
    let Ok(db_path) = std::env::var("TETHER_DB") else {
        eprintln!("缺少 TETHER_DB 环境变量（SQLite 文件路径）");
        std::process::exit(1);
    };
    mt::run(port, db_path).await;
}
