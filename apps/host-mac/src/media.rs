//! WebRTC remote-screen scaffold (Phase 2).
//!
//! Control-plane signaling rides vNext (`media.request` / `media.signal` /
//! `media.unavailable`). Pixel bits never go through the Durable Object — that
//! decision is locked in the architecture note (WebRTC).

use serde_json::{json, Value};

/// Stable reason when the host cannot open a screen session yet.
pub const WEBRTC_NOT_READY: &str = "webrtc_not_ready";

/// Reply to a phone `media.request` until a real PeerConnection exists.
pub fn unavailable_envelope(session_id: &str, reason: &str) -> Value {
    json!({
        "v": 1,
        "type": "media.unavailable",
        "payload": { "sessionId": session_id, "reason": reason }
    })
}

/// Placeholder for SDP/ICE handling — returns an unavailable notice for now.
pub fn handle_signal(_session_id: &str, _signal: &Value) -> Value {
    unavailable_envelope(_session_id, WEBRTC_NOT_READY)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_reason_is_stable() {
        let v = unavailable_envelope("live", WEBRTC_NOT_READY);
        assert_eq!(v["type"], "media.unavailable");
        assert_eq!(v["payload"]["reason"], WEBRTC_NOT_READY);
    }
}
