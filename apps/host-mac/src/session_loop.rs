//! Forward ACP bridge events over the vNext relay; accept enqueue/decide from clients.

use crate::acp_bridge::AcpBridge;
use crate::media::{self, WEBRTC_NOT_READY};
use crate::relay::{RelayConn, Role, RoomOrToken};
use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::path::Path;

const SESSION_ID: &str = "live";

pub async fn run_session_loop(opts: SessionLoopOpts<'_>) -> Result<()> {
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

    // Phase 1: plaintext control plane. AGENTS_REQUIRE_E2E=1 will refuse peers that
    // also announce e2e:false once both sides speak vnext.hello.
    let require_e2e = std::env::var("AGENTS_REQUIRE_E2E").ok().as_deref() == Some("1");
    let device_e2e = false;
    if require_e2e && !device_e2e {
        bail!("AGENTS_REQUIRE_E2E=1 but this host build still speaks plaintext (e2e unimplemented)");
    }
    relay
        .send_text(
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
                        "media.request"
                    ]
                }
            })
            .to_string(),
        )
        .await?;

    // Announce ready so the phone knows a device is hosting.
    relay
        .send_text(
            &json!({
                "v": 1,
                "type": "session.ready",
                "payload": { "sessionId": SESSION_ID, "harness": harness_label }
            })
            .to_string(),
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
                    relay.send_text(&envelope.to_string()).await?;
                } else if msg.get("op").and_then(|v| v.as_str()) == Some("error") {
                    bail!("bridge error: {}", msg.get("message").unwrap_or(&Value::Null));
                }
            }
            frame = relay.recv_text() => {
                match frame? {
                    None => bail!("relay closed"),
                    Some(text) => handle_client_frame(&mut bridge, &mut relay, &text).await?,
                }
            }
        }
    }
}

async fn handle_client_frame(
    bridge: &mut AcpBridge,
    relay: &mut RelayConn,
    text: &str,
) -> Result<()> {
    let v: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(_) => return Ok(()), // ignore non-JSON echo leftovers
    };
    if v.get("v").and_then(|x| x.as_u64()) != Some(1) {
        return Ok(());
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
        Some("media.request") | Some("media.signal") => {
            let session_id = v
                .pointer("/payload/sessionId")
                .and_then(|p| p.as_str())
                .unwrap_or(SESSION_ID);
            let reply = if v.get("type").and_then(|t| t.as_str()) == Some("media.signal") {
                let signal = v.pointer("/payload/signal").cloned().unwrap_or(Value::Null);
                media::handle_signal(session_id, &signal)
            } else {
                media::unavailable_envelope(session_id, WEBRTC_NOT_READY)
            };
            relay.send_text(&reply.to_string()).await?;
        }
        Some("vnext.hello") => {
            let peer_e2e = v
                .pointer("/payload/e2e")
                .and_then(|p| p.as_bool())
                .unwrap_or(false);
            let require_e2e = std::env::var("AGENTS_REQUIRE_E2E").ok().as_deref() == Some("1");
            if require_e2e && !peer_e2e {
                bail!("peer announced e2e=false while AGENTS_REQUIRE_E2E=1");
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
    pub harness: Value,
    pub cwd: &'a Path,
}
