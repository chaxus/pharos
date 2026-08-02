//! 外部 OIDC 身份验证 —— 中转 = 资源服务器，只验 token、不签 token。
//!
//! 身份由外部 IdP（Dex / Logto / 任何标准 OIDC）签发；中转拉一次 JWKS 缓存在内存，
//! 之后每个请求都是**本地 RS256 验签**，终端热路径不碰 IdP（见 changelog/2026-08-01-deployment-and-idp §5）。
//!
//! 配置驱动、不锁死某家 IdP：换 IdP 只改 `OIDC_ISSUER` / `OIDC_AUDIENCE`。
//! 身份键 = `sub`（IdP 的稳定用户 id）；`email` 不在 access token 里是 OIDC 规范行为，
//! 所以只把它当**展示名**（有就用，没有就退回 sub），绝不用来做归属判断。

use std::collections::HashMap;
use std::sync::{Mutex, RwLock};
use std::time::{Duration, Instant};

use jsonwebtoken::{decode, decode_header, Algorithm, DecodingKey, Validation};
use serde::Deserialize;

/// 验签成功后得到的身份。`sub` 是归属键，`label` 仅用于展示。
#[derive(Clone, Debug)]
pub struct Identity {
    pub sub: String,
    pub label: String,
}

#[derive(Deserialize)]
struct Claims {
    sub: String,
    #[serde(default)]
    email: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    preferred_username: Option<String>,
}

#[derive(Deserialize)]
struct Jwk {
    #[serde(default)]
    kty: String,
    #[serde(default)]
    kid: String,
    #[serde(default)]
    n: String,
    #[serde(default)]
    e: String,
}

#[derive(Deserialize)]
struct Jwks {
    keys: Vec<Jwk>,
}

#[derive(Deserialize)]
struct Discovery {
    jwks_uri: String,
}

/// JWKS 未命中 kid 时最多多久回源一次（防 IdP 被打）。
const REFRESH_COOLDOWN: Duration = Duration::from_secs(60);

pub struct Oidc {
    issuer: String,
    audience: String,
    jwks_url: String,
    http: reqwest::Client,
    keys: RwLock<HashMap<String, DecodingKey>>,
    last_refresh: Mutex<Option<Instant>>,
}

impl Oidc {
    /// 显式构造（测试 / 嵌入用）。不自动拉 JWKS —— 调用方决定何时 `refresh()`。
    pub fn new(issuer: impl Into<String>, audience: impl Into<String>, jwks_url: impl Into<String>) -> Self {
        Self {
            issuer: issuer.into(),
            audience: audience.into(),
            jwks_url: jwks_url.into(),
            http: reqwest::Client::builder().timeout(Duration::from_secs(10)).build().expect("构造 HTTP 客户端失败"),
            keys: RwLock::new(HashMap::new()),
            last_refresh: Mutex::new(None),
        }
    }

    /// 从环境变量构造；`OIDC_ISSUER` 未设则返回 None（本地开发用 TETHER_DEV_USER 时不需要 IdP）。
    ///
    /// `OIDC_JWKS_URL` 可选：不设则走 `{issuer}/.well-known/openid-configuration` 发现。
    pub async fn from_env() -> Option<Self> {
        let issuer = std::env::var("OIDC_ISSUER").ok().filter(|s| !s.is_empty())?;
        let audience = std::env::var("OIDC_AUDIENCE").unwrap_or_default();
        if audience.is_empty() {
            eprintln!("设了 OIDC_ISSUER 就必须设 OIDC_AUDIENCE（否则任何签给别家应用的 token 都能进来）");
            std::process::exit(1);
        }
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .expect("构造 HTTP 客户端失败");

        let jwks_url = match std::env::var("OIDC_JWKS_URL").ok().filter(|s| !s.is_empty()) {
            Some(u) => u,
            None => discover_jwks(&http, &issuer).await,
        };

        let oidc = Self {
            issuer,
            audience,
            jwks_url,
            http,
            keys: RwLock::new(HashMap::new()),
            last_refresh: Mutex::new(None),
        };
        // 启动时拉一次；失败不致命（首个请求会重试），但要吵出来。
        if let Err(e) = oidc.refresh().await {
            eprintln!("启动时拉 JWKS 失败（首个请求会重试）：{e}");
        }
        Some(oidc)
    }

    /// 拉 JWKS 并整体替换缓存（IdP 轮换密钥时新旧并存于同一份 JWKS，直接覆盖即可）。
    pub async fn refresh(&self) -> Result<(), String> {
        let jwks: Jwks = self
            .http
            .get(&self.jwks_url)
            .send()
            .await
            .map_err(|e| e.to_string())?
            .json()
            .await
            .map_err(|e| e.to_string())?;

        let mut next = HashMap::new();
        for k in jwks.keys {
            if k.kty != "RSA" || k.kid.is_empty() {
                continue; // 只认 RSA；没有 kid 无从索引
            }
            match DecodingKey::from_rsa_components(&k.n, &k.e) {
                Ok(dk) => {
                    next.insert(k.kid, dk);
                }
                Err(e) => eprintln!("JWKS 里有一把 RSA 公钥解析失败，跳过：{e}"),
            }
        }
        if next.is_empty() {
            return Err(format!("{} 没有可用的 RSA 公钥", self.jwks_url));
        }
        let n = next.len();
        *self.keys.write().unwrap() = next;
        *self.last_refresh.lock().unwrap() = Some(Instant::now());
        println!("JWKS 已缓存：{n} 把公钥（{}）", self.jwks_url);
        Ok(())
    }

    /// 验签 + 校验 iss/aud/exp；成功返回身份。任何一步不过一律返回 None（不区分原因，避免探测）。
    pub async fn verify(&self, token: &str) -> Option<Identity> {
        let kid = decode_header(token).ok()?.kid?;

        // 未命中 kid → 可能是 IdP 轮换了密钥，冷却期外回源拉一次再试。
        if !self.keys.read().unwrap().contains_key(&kid) {
            let stale = self.last_refresh.lock().unwrap().is_none_or(|t| t.elapsed() >= REFRESH_COOLDOWN);
            if !stale {
                return None;
            }
            if let Err(e) = self.refresh().await {
                eprintln!("按 kid 回源刷新 JWKS 失败：{e}");
                return None;
            }
        }
        let key = self.keys.read().unwrap().get(&kid)?.clone();

        let mut v = Validation::new(Algorithm::RS256);
        v.set_issuer(&[&self.issuer]);
        v.set_audience(&[&self.audience]);
        v.validate_exp = true;
        // 显式写死时钟容差（库的默认值也是 60s）：IdP 与中转常在不同机器上，
        // 不给容差会让边界上的 token 随机失败；给太多则等于延长了 token 寿命。
        v.leeway = 60;
        let c = decode::<Claims>(token, &key, &v).ok()?.claims;

        let label = c.email.or(c.preferred_username).or(c.name).unwrap_or_else(|| c.sub.clone());
        Some(Identity { sub: c.sub, label })
    }
}

/// OIDC 发现：`{issuer}/.well-known/openid-configuration` → `jwks_uri`。
async fn discover_jwks(http: &reqwest::Client, issuer: &str) -> String {
    let url = format!("{}/.well-known/openid-configuration", issuer.trim_end_matches('/'));
    match http.get(&url).send().await {
        Ok(r) => match r.json::<Discovery>().await {
            Ok(d) => return d.jwks_uri,
            Err(e) => eprintln!("解析 {url} 失败：{e}"),
        },
        Err(e) => eprintln!("拉 {url} 失败：{e}"),
    }
    // 发现失败时退回约定路径，让进程仍能起来（拉不到 key 时验签一律失败，不会放行）。
    let fallback = format!("{}/keys", issuer.trim_end_matches('/'));
    eprintln!("OIDC 发现失败，退回约定 JWKS 路径 {fallback}（可用 OIDC_JWKS_URL 显式指定）");
    fallback
}
