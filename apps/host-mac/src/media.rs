//! WebRTC remote-screen scaffold (Phase 2).
//!
//! On `media.request` the host proves ScreenCaptureKit still works (writes a local
//! PNG), then answers with a **signaling** envelope that carries a stub SDP offer.
//! Pixel bytes never ride the Durable Object — PeerConnection track wiring is next.

use crate::screen_spike::{self, SCREEN_RECORDING_DENIED};
use serde_json::{json, Value};
use std::path::PathBuf;

/// Capture worked; real RTCPeerConnection / RTP track not wired yet.
pub const WEBRTC_PC_PENDING: &str = "webrtc_pc_pending";

pub fn unavailable_envelope(session_id: &str, reason: &str) -> Value {
    json!({
        "v": 1,
        "type": "media.unavailable",
        "payload": { "sessionId": session_id, "reason": reason }
    })
}

fn stub_offer_sdp(width: u32, height: u32) -> String {
    format!(
        "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=agents-screen-stub\r\nt=0 0\r\na=agents-stub:1\r\na=capture:{width}x{height}\r\n"
    )
}

fn look_like_tcc_deny(err: &anyhow::Error) -> bool {
    let msg = err.to_string();
    msg.contains("ScreenCaptureKit")
        || msg.contains("shareable content")
        || msg.contains("content filter")
        || msg.contains("screenshot failed")
}

/// Handle `media.request`: capture locally, signal stub offer (no pixels on the wire).
pub fn handle_request(session_id: &str) -> Value {
    let path = PathBuf::from(format!("/tmp/agents-host-media-{session_id}.png"));
    match screen_spike::capture_png(&path) {
        Ok(info) => {
            let sdp = stub_offer_sdp(info.width, info.height);
            json!({
                "v": 1,
                "type": "media.signal",
                "payload": {
                    "sessionId": session_id,
                    "signal": {
                        "kind": "offer",
                        "sdp": sdp,
                        "stub": true,
                        "capture": {
                            "ok": true,
                            "width": info.width,
                            "height": info.height,
                            "path": path.display().to_string(),
                            "note": "PNG is local to the Mac only; PeerConnection track wiring is next"
                        },
                        "status": WEBRTC_PC_PENDING
                    }
                }
            })
        }
        Err(e) => {
            let reason = if look_like_tcc_deny(&e) {
                SCREEN_RECORDING_DENIED
            } else {
                "capture_failed"
            };
            unavailable_envelope(session_id, reason)
        }
    }
}

/// Placeholder for SDP/ICE answers from the phone.
pub fn handle_signal(session_id: &str, signal: &Value) -> Value {
    let kind = signal.get("kind").and_then(|k| k.as_str()).unwrap_or("");
    if kind == "answer" || kind == "ice" {
        return json!({
            "v": 1,
            "type": "media.signal",
            "payload": {
                "sessionId": session_id,
                "signal": { "kind": "status", "status": WEBRTC_PC_PENDING, "stub": true }
            }
        });
    }
    unavailable_envelope(session_id, WEBRTC_PC_PENDING)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_reason_is_stable() {
        let v = unavailable_envelope("live", WEBRTC_PC_PENDING);
        assert_eq!(v["type"], "media.unavailable");
        assert_eq!(v["payload"]["reason"], WEBRTC_PC_PENDING);
    }

    #[test]
    fn stub_sdp_mentions_capture_size() {
        let sdp = stub_offer_sdp(1280, 720);
        assert!(sdp.contains("1280x720"));
        assert!(sdp.contains("agents-stub"));
    }
}
