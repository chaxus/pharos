//! 集成测试的公共脚手架：一个 mock IdP（发 JWKS）+ 一个被测中转，都跑在临时端口上。
//!
//! 不碰进程环境变量（`mt::Config` 是显式结构体），所以测试可以并行跑。

#![allow(dead_code)]

use std::collections::HashSet;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::{routing::get, Json, Router};
use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
use serde::Serialize;
use serde_json::json;
use agents_relay::mt::{self, Config};
use agents_relay::oidc::Oidc;

/// 测试专用 RSA 密钥（**仅用于本测试**，故意提交进仓库；不是任何环境的真实密钥）。
pub const TEST_KID: &str = "test-key-1";
pub const TEST_PRIV_PEM: &str = include_str!("../fixtures/test-key.pem");
pub const TEST_PUB_N: &str = include_str!("../fixtures/test-key.n");
/// 攻击者持有的另一把 RSA 私钥：用来验证"签名对不上就进不来"。
pub const EVIL_PRIV_PEM: &str = include_str!("../fixtures/evil-key.pem");

pub const ISSUER_AUD: &str = "agents-web";

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs()
}

#[derive(Serialize)]
pub struct TestClaims {
    pub sub: String,
    pub aud: String,
    pub iss: String,
    pub exp: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
}

/// 用测试私钥签一枚 RS256 token。
pub fn mint(claims: &TestClaims, kid: &str, pem: &str) -> String {
    let mut h = Header::new(Algorithm::RS256);
    h.kid = Some(kid.to_string());
    encode(&h, claims, &EncodingKey::from_rsa_pem(pem.as_bytes()).expect("测试私钥解析失败")).unwrap()
}

/// 常规可用 token：给定 sub，有效期 1 小时，iss/aud 都对。
pub fn good_token(idp: &str, sub: &str) -> String {
    mint(
        &TestClaims {
            sub: sub.into(),
            aud: ISSUER_AUD.into(),
            iss: idp.into(),
            exp: now() + 3600,
            email: Some(format!("{sub}@example.com")),
        },
        TEST_KID,
        TEST_PRIV_PEM,
    )
}

/// 起一个 mock IdP：暴露 OIDC 发现文档 + JWKS。返回它的 issuer 基址。
pub async fn spawn_idp() -> String {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    let issuer = format!("http://{addr}");
    let iss = issuer.clone();

    let app = Router::new()
        .route(
            "/.well-known/openid-configuration",
            get(move || {
                let iss = iss.clone();
                async move { Json(json!({ "issuer": iss, "jwks_uri": format!("{iss}/keys") })) }
            }),
        )
        .route(
            "/keys",
            get(|| async {
                Json(json!({ "keys": [{
                    "kty": "RSA", "alg": "RS256", "use": "sig",
                    "kid": TEST_KID, "n": TEST_PUB_N.trim(), "e": "AQAB",
                }]}))
            }),
        );

    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    issuer
}

/// 被测中转的句柄。
pub struct Relay {
    pub http: String, // http://127.0.0.1:port
    pub ws: String,   // ws://127.0.0.1:port
    db_path: String,
}

impl Drop for Relay {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.db_path);
    }
}

static DB_SEQ: AtomicU32 = AtomicU32::new(0);

/// 中转配置的可调项（不写就用默认）。
pub struct Opts {
    pub dev_user: Option<String>,
    pub admin_subs: Vec<String>,
    pub admin_token: String,
    pub max_users: usize,
    pub max_concurrent: usize,
    pub max_devices: usize,
    /// None = 不接 IdP（纯 dev_user 模式）
    pub idp: Option<String>,
}

impl Default for Opts {
    fn default() -> Self {
        Self {
            dev_user: None,
            admin_subs: vec![],
            admin_token: String::new(),
            max_users: 20,
            max_concurrent: 20,
            max_devices: 20,
            idp: None,
        }
    }
}

/// 起一个被测中转（临时 SQLite + 临时端口）。
pub async fn spawn_relay(opts: Opts) -> Relay {
    let seq = DB_SEQ.fetch_add(1, Ordering::Relaxed);
    let db_path = std::env::temp_dir()
        .join(format!("agents-test-{}-{seq}.db", std::process::id()))
        .to_string_lossy()
        .into_owned();
    let _ = std::fs::remove_file(&db_path);

    let oidc = match &opts.idp {
        Some(issuer) => {
            let o = Oidc::new(issuer, ISSUER_AUD, format!("{issuer}/keys"));
            o.refresh().await.expect("拉 mock JWKS 失败");
            Some(o)
        }
        None => None,
    };

    let app = mt::build_router(Config {
        db_path: db_path.clone(),
        oidc,
        admin_subs: opts.admin_subs.into_iter().collect::<HashSet<_>>(),
        admin_token: opts.admin_token,
        dev_user: opts.dev_user,
        max_users: opts.max_users,
        max_concurrent: opts.max_concurrent,
        max_devices: opts.max_devices,
        web_origin: None,
        web_dir: None,
    });

    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    Relay { http: format!("http://{addr}"), ws: format!("ws://{addr}"), db_path }
}

/// 起「mock IdP + 接了它的中转」这对常用组合。
pub async fn spawn_pair(mut opts: Opts) -> (String, Relay) {
    let idp = spawn_idp().await;
    opts.idp = Some(idp.clone());
    let relay = spawn_relay(opts).await;
    (idp, relay)
}

// ── WebSocket 客户端脚手架 ────────────────────────────────────────────────
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

pub type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// 连 WS；握手被拒时返回 Err(状态码)，方便断言 401/403/503。
async fn connect(url: String) -> Result<Ws, u16> {
    match tokio_tungstenite::connect_async(url).await {
        Ok((ws, _)) => Ok(ws),
        Err(tokio_tungstenite::tungstenite::Error::Http(r)) => Err(r.status().as_u16()),
        Err(e) => panic!("非预期的 WS 错误：{e}"),
    }
}

pub async fn connect_web(relay: &Relay, token: Option<&str>) -> Result<Ws, u16> {
    let url = match token {
        Some(t) => format!("{}/ws?role=web&token={}", relay.ws, urlencoding(t)),
        None => format!("{}/ws?role=web", relay.ws),
    };
    connect(url).await
}

pub async fn connect_agent(relay: &Relay, token: &str) -> Result<Ws, u16> {
    connect(format!("{}/ws?role=agent&token={}", relay.ws, urlencoding(token))).await
}

/// JWT 里有 `.` 和可能的 `-`/`_`，这些在查询串里都是安全的；只需处理极少数意外字符。
fn urlencoding(s: &str) -> String {
    s.replace('+', "%2B").replace('/', "%2F").replace('=', "%3D")
}

pub async fn send(ws: &mut Ws, v: serde_json::Value) {
    ws.send(Message::Text(v.to_string().into())).await.unwrap();
}

/// 收下一条文本帧；2 秒内没有则返回 None（用来断言"不该收到"）。
pub async fn recv(ws: &mut Ws) -> Option<serde_json::Value> {
    let fut = async {
        while let Some(Ok(m)) = ws.next().await {
            if let Message::Text(t) = m {
                return serde_json::from_str(&t).ok();
            }
        }
        None
    };
    tokio::time::timeout(std::time::Duration::from_secs(2), fut).await.ok().flatten()
}

/// web 连上后握手，返回 `web.ready` 里的设备列表。
pub async fn hello(ws: &mut Ws) -> Vec<serde_json::Value> {
    send(ws, json!({ "t": "web.hello", "v": 1 })).await;
    let ready = recv(ws).await.expect("没收到 web.ready");
    assert_eq!(ready["t"], "web.ready");
    ready["devices"].as_array().cloned().unwrap_or_default()
}

/// 让刚建立的连接有机会完成注册/广播。
pub async fn settle() {
    tokio::time::sleep(std::time::Duration::from_millis(120)).await;
}

// ── HTTP 脚手架 ───────────────────────────────────────────────────────────
pub fn client() -> reqwest::Client {
    reqwest::Client::new()
}

/// 带 Bearer 的 GET。
pub async fn get_auth(relay: &Relay, path: &str, token: Option<&str>) -> (u16, String) {
    let mut req = client().get(format!("{}{path}", relay.http));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    let r = req.send().await.unwrap();
    (r.status().as_u16(), r.text().await.unwrap_or_default())
}

/// 建一台属于 `token` 持有者的设备，返回 (deviceId, 明文令牌)。
pub async fn create_device(relay: &Relay, token: Option<&str>, name: &str) -> (String, String) {
    let mut req = client().post(format!("{}/devices", relay.http)).json(&json!({ "name": name }));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    let r = req.send().await.unwrap();
    assert_eq!(r.status().as_u16(), 200, "建设备失败");
    let j: serde_json::Value = r.json().await.unwrap();
    (j["deviceId"].as_str().unwrap().to_string(), j["token"].as_str().unwrap().to_string())
}
