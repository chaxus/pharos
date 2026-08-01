//! 隔离、设备自助、配额、admin 门禁 —— 多租户的另一半。
//!
//! 这是这个项目最不能错的地方：一个用户绝不能看见/连上/注入另一个用户的设备。

mod common;

use common::*;
use serde_json::json;

/// 设备自助全链路：登录用户自己建令牌 → agent 用它连上 → 网页看见它上线。
#[tokio::test]
async fn device_self_service_end_to_end() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let alice = good_token(&idp, "alice");

    let (dev_id, dev_token) = create_device(&relay, Some(&alice), "alice 的 Mac").await;

    // 还没起 agent：登记了，但离线。
    let (code, body) = get_auth(&relay, "/devices", Some(&alice)).await;
    assert_eq!(code, 200);
    let j: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(j["devices"][0]["id"], dev_id);
    assert_eq!(j["devices"][0]["online"], false);

    // agent 用令牌连上
    let _agent = connect_agent(&relay, &dev_token).await.expect("agent 应能用令牌连上");
    settle().await;

    let mut web = connect_web(&relay, Some(&alice)).await.unwrap();
    let devices = hello(&mut web).await;
    assert_eq!(devices.len(), 1, "网页应看到自己那台设备");
    assert_eq!(devices[0]["id"], dev_id);
    assert_eq!(devices[0]["online"], true);
}

#[tokio::test]
async fn unknown_device_token_is_rejected() {
    let (_idp, relay) = spawn_pair(Opts::default()).await;
    assert_eq!(connect_agent(&relay, "deadbeef").await.unwrap_err(), 401);
}

/// 吊销后，令牌立刻作废（新连接连不上）。
#[tokio::test]
async fn revoked_device_token_stops_working() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let alice = good_token(&idp, "alice");
    let (dev_id, dev_token) = create_device(&relay, Some(&alice), "临时机器").await;

    let r = client()
        .delete(format!("{}/devices/{dev_id}", relay.http))
        .bearer_auth(&alice)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);

    assert_eq!(connect_agent(&relay, &dev_token).await.unwrap_err(), 401, "吊销后应连不上");
}

/// bob 不能删 alice 的设备。
#[tokio::test]
async fn cannot_revoke_someone_elses_device() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let alice = good_token(&idp, "alice");
    let bob = good_token(&idp, "bob");
    let (dev_id, dev_token) = create_device(&relay, Some(&alice), "alice 的 Mac").await;

    let r = client()
        .delete(format!("{}/devices/{dev_id}", relay.http))
        .bearer_auth(&bob)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 404, "删别人的设备应失败");

    // 令牌仍然有效 —— 确认删除请求真的没落库。
    connect_agent(&relay, &dev_token).await.expect("alice 的令牌不该被 bob 删掉");
}

/// 隔离①：bob 的设备列表里看不到 alice 的设备。
#[tokio::test]
async fn device_list_is_isolated_per_user() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let alice = good_token(&idp, "alice");
    let bob = good_token(&idp, "bob");

    let (_id, dev_token) = create_device(&relay, Some(&alice), "alice 的 Mac").await;
    let _agent = connect_agent(&relay, &dev_token).await.unwrap();
    settle().await;

    let mut a_web = connect_web(&relay, Some(&alice)).await.unwrap();
    assert_eq!(hello(&mut a_web).await.len(), 1, "alice 应看到自己的设备");

    let mut b_web = connect_web(&relay, Some(&bob)).await.unwrap();
    assert_eq!(hello(&mut b_web).await.len(), 0, "bob 不该看到 alice 的设备");

    // bob 自己的 /devices 也应是空的
    let (_, body) = get_auth(&relay, "/devices", Some(&bob)).await;
    let j: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(j["devices"].as_array().unwrap().len(), 0);
}

/// 隔离②：bob 就算知道 deviceId，也开不了 alice 设备上的终端。
#[tokio::test]
async fn cannot_open_pty_on_another_users_device() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let alice = good_token(&idp, "alice");
    let bob = good_token(&idp, "bob");

    let (dev_id, dev_token) = create_device(&relay, Some(&alice), "alice 的 Mac").await;
    let mut agent = connect_agent(&relay, &dev_token).await.unwrap();
    settle().await;

    let mut b_web = connect_web(&relay, Some(&bob)).await.unwrap();
    hello(&mut b_web).await;
    send(&mut b_web, json!({ "t": "pty.open", "deviceId": dev_id, "sid": "s1", "cols": 80, "rows": 24 })).await;

    let reply = recv(&mut b_web).await.expect("应收到拒绝");
    assert_eq!(reply["t"], "error", "越权开终端应被拒");

    // 更要紧的：agent 侧根本不该收到这条 pty.open。
    assert!(recv(&mut agent).await.is_none(), "越权的 pty.open 不该到达 agent");
}

/// 隔离③：拿到别人的 sid 也没用 —— 输入只在"开这条会话的那个连接"上转发。
#[tokio::test]
async fn cannot_inject_into_another_connections_session() {
    let (idp, relay) = spawn_pair(Opts::default()).await;
    let alice = good_token(&idp, "alice");
    let bob = good_token(&idp, "bob");

    let (dev_id, dev_token) = create_device(&relay, Some(&alice), "alice 的 Mac").await;
    let mut agent = connect_agent(&relay, &dev_token).await.unwrap();
    settle().await;

    // alice 正常开一条会话
    let mut a_web = connect_web(&relay, Some(&alice)).await.unwrap();
    hello(&mut a_web).await;
    send(&mut a_web, json!({ "t": "pty.open", "deviceId": dev_id, "sid": "sX", "cols": 80, "rows": 24 })).await;
    let open = recv(&mut agent).await.expect("agent 应收到 pty.open");
    assert_eq!(open["t"], "pty.open");

    // bob 拿着同一个 sid 往里灌输入
    let mut b_web = connect_web(&relay, Some(&bob)).await.unwrap();
    hello(&mut b_web).await;
    send(&mut b_web, json!({ "t": "pty.input", "sid": "sX", "data": "rm -rf /\n" })).await;

    assert!(recv(&mut agent).await.is_none(), "别的连接注入的输入不该到达 agent");
}

// ── 配额 ──────────────────────────────────────────────────────────────────
#[tokio::test]
async fn per_user_device_quota_is_enforced() {
    let (idp, relay) = spawn_pair(Opts { max_devices: 2, ..Default::default() }).await;
    let alice = good_token(&idp, "alice");

    create_device(&relay, Some(&alice), "机器 1").await;
    create_device(&relay, Some(&alice), "机器 2").await;

    let r = client()
        .post(format!("{}/devices", relay.http))
        .bearer_auth(&alice)
        .json(&json!({ "name": "机器 3" }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 400, "超出每人设备上限应被拒");
}

/// 用户数满了之后，**新**用户进不来，老用户不受影响。
#[tokio::test]
async fn user_quota_blocks_new_users_only() {
    let (idp, relay) = spawn_pair(Opts { max_users: 2, ..Default::default() }).await;

    let a = good_token(&idp, "alice");
    let b = good_token(&idp, "bob");
    let c = good_token(&idp, "carol");

    assert_eq!(get_auth(&relay, "/me", Some(&a)).await.0, 200);
    assert_eq!(get_auth(&relay, "/me", Some(&b)).await.0, 200);
    assert_eq!(get_auth(&relay, "/me", Some(&c)).await.0, 403, "第三个用户应被配额挡住");

    // 已建档的用户照常
    assert_eq!(get_auth(&relay, "/me", Some(&a)).await.0, 200);
    assert_eq!(connect_web(&relay, Some(&c)).await.unwrap_err(), 403);
}

/// 并发槽：按**用户**计，同一用户多标签页共享一个槽。
#[tokio::test]
async fn concurrency_slots_are_per_user() {
    let (idp, relay) = spawn_pair(Opts { max_concurrent: 1, ..Default::default() }).await;
    let alice = good_token(&idp, "alice");
    let bob = good_token(&idp, "bob");

    let _a1 = connect_web(&relay, Some(&alice)).await.expect("alice 第一个连接应成功");
    let _a2 = connect_web(&relay, Some(&alice)).await.expect("同一用户第二个标签页应共享槽位");
    assert_eq!(connect_web(&relay, Some(&bob)).await.unwrap_err(), 503, "槽位满时别的用户应被拒");
}

// ── admin 门禁 ────────────────────────────────────────────────────────────
#[tokio::test]
async fn admin_endpoints_require_admin() {
    let (idp, relay) = spawn_pair(Opts {
        admin_subs: vec!["root".into()],
        admin_token: "break-glass".into(),
        ..Default::default()
    })
    .await;

    let alice = good_token(&idp, "alice");
    let root = good_token(&idp, "root");

    assert_eq!(get_auth(&relay, "/admin/users", None).await.0, 401, "无身份应被拒");
    assert_eq!(get_auth(&relay, "/admin/users", Some(&alice)).await.0, 401, "普通用户应被拒");

    let (code, body) = get_auth(&relay, "/admin/users", Some(&root)).await;
    assert_eq!(code, 200, "ADMIN_SUBS 内的 sub 应放行");
    assert!(body.contains("\"users\""));

    // break-glass 头
    let r = client()
        .get(format!("{}/admin/users", relay.http))
        .header("X-Admin-Token", "break-glass")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);

    // 错的 break-glass 令牌不行
    let r = client()
        .get(format!("{}/admin/users", relay.http))
        .header("X-Admin-Token", "guess")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 401);
}

/// 管理员删用户会连带删掉其设备令牌。
#[tokio::test]
async fn admin_delete_user_revokes_their_devices() {
    let (idp, relay) =
        spawn_pair(Opts { admin_subs: vec!["root".into()], ..Default::default() }).await;
    let alice = good_token(&idp, "alice");
    let root = good_token(&idp, "root");

    let (_id, dev_token) = create_device(&relay, Some(&alice), "alice 的 Mac").await;

    let r = client()
        .delete(format!("{}/admin/users/alice", relay.http))
        .bearer_auth(&root)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status().as_u16(), 200);

    assert_eq!(connect_agent(&relay, &dev_token).await.unwrap_err(), 401, "删用户应连带作废其设备令牌");
}
