//! Forward ACP bridge events over the vNext relay; accept enqueue/decide from clients.

use crate::acp_bridge::AcpBridge;
use crate::e2e::{self, E2eBox};
use crate::media::MediaHub;
use crate::relay::{RelayConn, Role, RoomOrToken};
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::path::Path;

const SESSION_ID: &str = "live";

pub async fn run_session_loop(opts: SessionLoopOpts<'_>) -> Result<()> {
    let e2e = E2eBox::derive(opts.e2e_secret)?;
    let require_e2e = std::env::var("AGENTS_REQUIRE_E2E").ok().as_deref() == Some("1");
    let device_e2e = true;
    if require_e2e && !device_e2e {
        bail!("AGENTS_REQUIRE_E2E=1 but e2e is disabled");
    }

    let mut relay = RelayConn::connect(opts.url, opts.key, Role::Device, opts.room_or_token).await?;
    let mut bridge = AcpBridge::spawn(&AcpBridge::default_script()?).await?;
    bridge
        .start_session(SESSION_ID, opts.cwd, opts.harness.clone())
        .await?;

    let harness_label = opts
        .harness
        .get("label")
        .and_then(|v| v.as_str())
        .or_else(|| opts.harness.get("command").and_then(|v| v.as_str()))
        .unwrap_or("acp");

    let mut media = MediaHub::new(SESSION_ID);

    send_clear(
        &mut relay,
        &json!({
            "v": 1,
            "type": "vnext.hello",
            "payload": {
                "role": "device",
                "e2e": device_e2e,
                "features": [
                    "session.enqueue",
                    "session.decide",
                    "session.stop",
                    "session.event",
                    "media.request",
                    "media.signal",
                    "vnext.sealed"
                ]
            }
        }),
    )
    .await?;

    send_app(
        &mut relay,
        &e2e,
        &json!({
            "v": 1,
            "type": "session.ready",
            "payload": { "sessionId": SESSION_ID, "harness": harness_label }
        }),
    )
    .await?;

    loop {
        tokio::select! {
            msg = bridge.recv() => {
                let msg = msg?;
                if msg.get("op").and_then(|v| v.as_str()) == Some("event") {
                    let event = msg.get("event").cloned().unwrap_or(Value::Null);
                    let envelope = json!({
                        "v": 1,
                        "type": "session.event",
                        "payload": { "sessionId": SESSION_ID, "event": event }
                    });
                    send_app(&mut relay, &e2e, &envelope).await?;
                } else if msg.get("op").and_then(|v| v.as_str()) == Some("error") {
                    bail!("bridge error: {}", msg.get("message").unwrap_or(&Value::Null));
                }
            }
            Some(env) = media.outbound.recv() => {
                send_app(&mut relay, &e2e, &env).await?;
            }
            frame = relay.recv_text() => {
                match frame? {
                    None => bail!("relay closed"),
                    Some(text) => {
                        handle_client_frame(
                            &mut bridge,
                            &mut relay,
                            &e2e,
                            &mut media,
                            require_e2e,
                            &text,
                        )
                        .await?
                    }
                }
            }
        }
    }
}

async fn send_clear(relay: &mut RelayConn, v: &Value) -> Result<()> {
    relay.send_text(&v.to_string()).await
}

async fn send_app(relay: &mut RelayConn, e2e: &E2eBox, inner: &Value) -> Result<()> {
    let sealed = e2e.seal_json(inner)?;
    relay.send_text(&sealed.to_string()).await
}

async fn handle_client_frame(
    bridge: &mut AcpBridge,
    relay: &mut RelayConn,
    e2e: &E2eBox,
    media: &mut MediaHub,
    require_e2e: bool,
    text: &str,
) -> Result<()> {
    let mut v: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(_) => return Ok(()),
    };
    if v.get("v").and_then(|x| x.as_u64()) != Some(1) {
        return Ok(());
    }
    let ty = v.get("type").and_then(|t| t.as_str()).unwrap_or("");
    if ty == "vnext.sealed" {
        v = e2e.open_json(&v)?;
    } else if !e2e::is_cleartext_type(ty) {
        bail!("refusing plaintext application frame type={ty}");
    }

    match v.get("type").and_then(|t| t.as_str()) {
        Some("session.enqueue") => {
            let prompt = v
                .pointer("/payload/prompt")
                .and_then(|p| p.as_str())
                .context("enqueue prompt")?;
            bridge
                .send(json!({ "op": "enqueue", "prompt": prompt }))
                .await?;
        }
        Some("session.decide") => {
            let request_id = v
                .pointer("/payload/requestId")
                .and_then(|p| p.as_str())
                .context("decide requestId")?;
            let allow = v
                .pointer("/payload/allow")
                .and_then(|p| p.as_bool())
                .unwrap_or(false);
            bridge
                .send(json!({
                    "op": "decide",
                    "requestId": request_id,
                    "allow": allow
                }))
                .await?;
        }
        Some("session.stop") => {
            bridge.send(json!({ "op": "stop" })).await?;
        }
        Some("media.request") => {
            let reply = media.handle_request().await;
            send_app(relay, e2e, &reply).await?;
        }
        Some("media.signal") => {
            let signal = v.pointer("/payload/signal").cloned().unwrap_or(Value::Null);
            if let Some(reply) = media.handle_signal(&signal).await? {
                send_app(relay, e2e, &reply).await?;
            }
        }
        Some("vnext.hello") => {
            let peer_e2e = v
                .pointer("/payload/e2e")
                .and_then(|p| p.as_bool())
                .unwrap_or(false);
            if require_e2e && !peer_e2e {
                bail!("peer announced e2e=false while AGENTS_REQUIRE_E2E=1");
            }
            if !peer_e2e {
                bail!("peer does not speak E2E; upgrade the client or unset AGENTS_REQUIRE_E2E");
            }
        }
        _ => {}
    }
    Ok(())
}

pub struct SessionLoopOpts<'a> {
    pub url: &'a str,
    pub key: &'a str,
    pub room_or_token: RoomOrToken<'a>,
    pub e2e_secret: &'a str,
    pub harness: Value,
    pub cwd: &'a Path,
}
