//! 身份验证回归 —— 中转是资源服务器，这些是它的门。
//!
//! 每条都对应一种"本不该进来"的 token；OIDC 返工后这些必须一直红着脸拦住。

mod common;

use common::*;
use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};

#[tokio::test]
async fn health_is_open() {
    let (_idp, relay) = spawn_pair(Opts::default()).await;
    let (code, body) = get_auth(&relay, "/health", None).await;
    assert_eq!(code, 200);
    assert_eq!(body, "ok");
}

#[tokio::test]
async fn valid_token_passes_and_me_returns_sub() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let t = good_token(&idp, "alice");

    let (code, body) = get_auth(&relay, "/me", Some(&t)).await;
    assert_eq!(code, 200, "合法 token 应通过：{body}");
    let j: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(j["sub"], "alice");
    assert_eq!(j["label"], "alice@example.com", "label 应取 email claim");
    assert_eq!(j["admin"], false);

    // WS 握手同样应通过
    let mut ws = connect_web(&relay, Some(&t)).await.expect("WS 应握手成功");
    hello(&mut ws).await;
}

#[tokio::test]
async fn no_token_is_rejected() {
    let (_idp, relay) = spawn_pair(Opts::default()).await;
    assert_eq!(get_auth(&relay, "/me", None).await.0, 401);
    assert_eq!(connect_web(&relay, None).await.unwrap_err(), 401);
}

#[tokio::test]
async fn garbage_token_is_rejected() {
    let (_idp, relay) = spawn_pair(Opts::default()).await;
    assert_eq!(get_auth(&relay, "/me", Some("not-a-jwt")).await.0, 401);
    assert_eq!(connect_web(&relay, Some("not-a-jwt")).await.unwrap_err(), 401);
}

/// 攻击者用**自己的** RSA 私钥签，但冒用中转认识的 kid。签名对不上 → 拒。
#[tokio::test]
async fn token_signed_by_wrong_key_is_rejected() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let forged = mint(
        &TestClaims {
            sub: "attacker".into(),
            aud: ISSUER_AUD.into(),
            iss: idp.clone(),
            exp: now() + 3600,
            email: None,
        },
        TEST_KID, // 冒用合法 kid
        EVIL_PRIV_PEM,
    );
    assert_eq!(get_auth(&relay, "/me", Some(&forged)).await.0, 401);
    assert_eq!(connect_web(&relay, Some(&forged)).await.unwrap_err(), 401);
}

/// 算法混淆：拿 RSA **公钥**当 HMAC 密钥签 HS256。Validation 限定 RS256 → 拒。
#[tokio::test]
async fn algorithm_confusion_is_rejected() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let mut h = Header::new(Algorithm::HS256);
    h.kid = Some(TEST_KID.to_string());
    let claims = TestClaims {
        sub: "attacker".into(),
        aud: ISSUER_AUD.into(),
        iss: idp,
        exp: now() + 3600,
        email: None,
    };
    let forged =
        encode(&h, &claims, &EncodingKey::from_secret(TEST_PUB_N.trim().as_bytes())).unwrap();
    assert_eq!(get_auth(&relay, "/me", Some(&forged)).await.0, 401);
}

/// 过期即拒。注意中转有 **60 秒时钟容差**（`oidc.rs` 里显式设的 `leeway`），
/// 所以这里用一小时前过期的 token，别用刚好卡在容差边缘的。
#[tokio::test]
async fn expired_token_is_rejected() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let stale = mint(
        &TestClaims {
            sub: "alice".into(),
            aud: ISSUER_AUD.into(),
            iss: idp,
            exp: now() - 3600,
            email: None,
        },
        TEST_KID,
        TEST_PRIV_PEM,
    );
    assert_eq!(get_auth(&relay, "/me", Some(&stale)).await.0, 401);
    assert_eq!(connect_web(&relay, Some(&stale)).await.unwrap_err(), 401);
}

/// 同一个 IdP 签给**别的应用**的 token 不能拿来进 agents。
#[tokio::test]
async fn wrong_audience_is_rejected() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let other_app = mint(
        &TestClaims {
            sub: "alice".into(),
            aud: "some-other-app".into(),
            iss: idp,
            exp: now() + 3600,
            email: None,
        },
        TEST_KID,
        TEST_PRIV_PEM,
    );
    assert_eq!(get_auth(&relay, "/me", Some(&other_app)).await.0, 401);
}

#[tokio::test]
async fn wrong_issuer_is_rejected() {
    let (_idp, relay) = spawn_pair(Opts::default()).await;
    let elsewhere = mint(
        &TestClaims {
            sub: "alice".into(),
            aud: ISSUER_AUD.into(),
            iss: "https://evil.example.com".into(),
            exp: now() + 3600,
            email: None,
        },
        TEST_KID,
        TEST_PRIV_PEM,
    );
    assert_eq!(get_auth(&relay, "/me", Some(&elsewhere)).await.0, 401);
}

/// 未知 kid：JWKS 里查不到就没得验，且不能因此放行。
#[tokio::test]
async fn unknown_kid_is_rejected() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let odd = mint(
        &TestClaims {
            sub: "alice".into(),
            aud: ISSUER_AUD.into(),
            iss: idp,
            exp: now() + 3600,
            email: None,
        },
        "no-such-kid",
        TEST_PRIV_PEM,
    );
    assert_eq!(get_auth(&relay, "/me", Some(&odd)).await.0, 401);
}

/// 本地开发旁路：设了 TETHER_DEV_USER 就不要 token —— 这是刻意的，
/// 但也正因为危险，要有测试钉住它"只在设了的时候生效"。
#[tokio::test]
async fn dev_user_bypass_works_when_set() {
    let relay = spawn_relay(Opts { dev_user: Some("dev@local".into()), ..Default::default() }).await;
    let (code, body) = get_auth(&relay, "/me", None).await;
    assert_eq!(code, 200);
    let j: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(j["sub"], "dev@local");
    connect_web(&relay, None).await.expect("dev 模式下无 token 也应连上");
}
