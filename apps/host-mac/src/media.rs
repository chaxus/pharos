//! WebRTC remote screen: PeerConnection + DataChannel JPEG frames.
//!
//! SDP/ICE ride sealed `media.signal` on the control plane. Pixel bytes go over the
//! WebRTC DataChannel named `screen` — never through the Durable Object.

use crate::screen_spike::{self, SCREEN_RECORDING_DENIED};
use anyhow::{Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use bytes::Bytes;
use jpeg_encoder::{ColorType, Encoder};
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::sync::{mpsc, Mutex};
use webrtc::api::interceptor_registry::register_default_interceptors;
use webrtc::api::media_engine::MediaEngine;
use webrtc::api::APIBuilder;
use webrtc::data_channel::data_channel_init::RTCDataChannelInit;
use webrtc::data_channel::RTCDataChannel;
use webrtc::ice_transport::ice_candidate::RTCIceCandidateInit;
use webrtc::ice_transport::ice_server::RTCIceServer;
use webrtc::interceptor::registry::Registry;
use webrtc::peer_connection::configuration::RTCConfiguration;
use webrtc::peer_connection::peer_connection_state::RTCPeerConnectionState;
use webrtc::peer_connection::sdp::session_description::RTCSessionDescription;
use webrtc::peer_connection::RTCPeerConnection;

/// Capture / PC failed for a known reason.
pub const WEBRTC_PC_PENDING: &str = "webrtc_pc_pending";

pub fn unavailable_envelope(session_id: &str, reason: &str) -> Value {
    json!({
        "v": 1,
        "type": "media.unavailable",
        "payload": { "sessionId": session_id, "reason": reason }
    })
}

fn signal_envelope(session_id: &str, signal: Value) -> Value {
    json!({
        "v": 1,
        "type": "media.signal",
        "payload": { "sessionId": session_id, "signal": signal }
    })
}

fn look_like_tcc_deny(err: &anyhow::Error) -> bool {
    let msg = err.to_string();
    msg.contains("ScreenCaptureKit")
        || msg.contains("shareable content")
        || msg.contains("content filter")
        || msg.contains("screenshot failed")
}

fn encode_jpeg(frame: &screen_spike::CaptureFrame, quality: u8) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let enc = Encoder::new(&mut out, quality);
    enc.encode(&frame.rgba, frame.width as u16, frame.height as u16, ColorType::Rgba)
        .context("jpeg encode")?;
    Ok(out)
}

/// Live media session owned by the host session loop.
pub struct MediaHub {
    session_id: String,
    pc: Option<Arc<RTCPeerConnection>>,
    /// Outbound signaling envelopes for the session loop to seal+send.
    pub outbound: mpsc::Receiver<Value>,
    outbound_tx: mpsc::Sender<Value>,
    capture_stop: Option<tokio::sync::watch::Sender<bool>>,
}

impl MediaHub {
    pub fn new(session_id: impl Into<String>) -> Self {
        let (outbound_tx, outbound) = mpsc::channel(32);
        Self {
            session_id: session_id.into(),
            pc: None,
            outbound,
            outbound_tx,
            capture_stop: None,
        }
    }

    pub async fn handle_request(&mut self) -> Value {
        // Prove capture works before allocating a PC.
        let probe = match screen_spike::capture_rgba() {
            Ok(f) => f,
            Err(e) => {
                let reason = if look_like_tcc_deny(&e) {
                    SCREEN_RECORDING_DENIED
                } else {
                    "capture_failed"
                };
                return unavailable_envelope(&self.session_id, reason);
            }
        };

        if let Err(e) = self.start_pc(probe.width, probe.height).await {
            return unavailable_envelope(&self.session_id, &format!("pc_failed:{e}"));
        }

        // Offer is pushed asynchronously via outbound after create_offer; also return it here.
        // start_pc already sent offer+ICE on outbound; return a status ack for the request path.
        signal_envelope(
            &self.session_id,
            json!({
                "kind": "status",
                "status": "offering",
                "capture": { "ok": true, "width": probe.width, "height": probe.height },
                "transport": "webrtc-datachannel",
                "channel": "screen"
            }),
        )
    }

    async fn start_pc(&mut self, width: u32, height: u32) -> Result<()> {
        self.shutdown().await;

        let mut media = MediaEngine::default();
        let mut registry = Registry::new();
        registry = register_default_interceptors(registry, &mut media)
            .context("register interceptors")?;
        let api = APIBuilder::new()
            .with_media_engine(media)
            .with_interceptor_registry(registry)
            .build();

        let config = RTCConfiguration {
            ice_servers: vec![RTCIceServer {
                urls: vec!["stun:stun.l.google.com:19302".into()],
                ..Default::default()
            }],
            ..Default::default()
        };
        let pc = Arc::new(api.new_peer_connection(config).await.context("new pc")?);

        let session_id = self.session_id.clone();
        let tx = self.outbound_tx.clone();
        pc.on_ice_candidate(Box::new(move |c| {
            let session_id = session_id.clone();
            let tx = tx.clone();
            Box::pin(async move {
                if let Some(c) = c {
                    if let Ok(init) = c.to_json() {
                        let _ = tx
                            .send(signal_envelope(
                                &session_id,
                                json!({
                                    "kind": "ice",
                                    "candidate": init.candidate,
                                    "sdpMid": init.sdp_mid,
                                    "sdpMLineIndex": init.sdp_mline_index,
                                }),
                            ))
                            .await;
                    }
                }
            })
        }));

        let dc = pc
            .create_data_channel(
                "screen",
                Some(RTCDataChannelInit {
                    ordered: Some(true),
                    ..Default::default()
                }),
            )
            .await
            .context("create data channel")?;

        let (stop_tx, stop_rx) = tokio::sync::watch::channel(false);
        spawn_capture_loop(dc, stop_rx, width, height);

        let offer = pc.create_offer(None).await.context("create_offer")?;
        pc.set_local_description(offer.clone())
            .await
            .context("set_local_description")?;

        let _ = self
            .outbound_tx
            .send(signal_envelope(
                &self.session_id,
                json!({
                    "kind": "offer",
                    "sdp": offer.sdp,
                    "stub": false,
                    "capture": { "ok": true, "width": width, "height": height },
                    "transport": "webrtc-datachannel",
                    "channel": "screen"
                }),
            ))
            .await;

        let session_id = self.session_id.clone();
        let tx = self.outbound_tx.clone();
        pc.on_peer_connection_state_change(Box::new(move |s| {
            let session_id = session_id.clone();
            let tx = tx.clone();
            Box::pin(async move {
                let _ = tx
                    .send(signal_envelope(
                        &session_id,
                        json!({ "kind": "status", "pc": format!("{s:?}") }),
                    ))
                    .await;
                if s == RTCPeerConnectionState::Failed {
                    let _ = tx
                        .send(unavailable_envelope(&session_id, "pc_failed"))
                        .await;
                }
            })
        }));

        self.pc = Some(pc);
        self.capture_stop = Some(stop_tx);
        Ok(())
    }

    pub async fn handle_signal(&mut self, signal: &Value) -> Result<Option<Value>> {
        let kind = signal.get("kind").and_then(|k| k.as_str()).unwrap_or("");
        let pc = match &self.pc {
            Some(pc) => pc.clone(),
            None => {
                return Ok(Some(unavailable_envelope(
                    &self.session_id,
                    WEBRTC_PC_PENDING,
                )))
            }
        };

        match kind {
            "answer" => {
                let sdp = signal
                    .get("sdp")
                    .and_then(|s| s.as_str())
                    .context("answer sdp")?;
                let answer = RTCSessionDescription::answer(sdp.to_owned())
                    .context("parse answer")?;
                pc.set_remote_description(answer)
                    .await
                    .context("set_remote_description")?;
                Ok(None)
            }
            "ice" => {
                let candidate = signal
                    .get("candidate")
                    .and_then(|c| c.as_str())
                    .context("ice candidate")?;
                let init = RTCIceCandidateInit {
                    candidate: candidate.to_owned(),
                    sdp_mid: signal
                        .get("sdpMid")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_owned()),
                    sdp_mline_index: signal
                        .get("sdpMLineIndex")
                        .and_then(|v| v.as_u64())
                        .map(|n| n as u16),
                    ..Default::default()
                };
                pc.add_ice_candidate(init)
                    .await
                    .context("add_ice_candidate")?;
                Ok(None)
            }
            _ => Ok(Some(unavailable_envelope(
                &self.session_id,
                WEBRTC_PC_PENDING,
            ))),
        }
    }

    pub async fn shutdown(&mut self) {
        if let Some(stop) = self.capture_stop.take() {
            let _ = stop.send(true);
        }
        if let Some(pc) = self.pc.take() {
            let _ = pc.close().await;
        }
    }
}

fn spawn_capture_loop(
    dc: Arc<RTCDataChannel>,
    mut stop_rx: tokio::sync::watch::Receiver<bool>,
    _width: u32,
    _height: u32,
) {
    tokio::spawn(async move {
        // Wait until the data channel opens.
        let opened = Arc::new(Mutex::new(false));
        {
            let opened = opened.clone();
            dc.on_open(Box::new(move || {
                let opened = opened.clone();
                Box::pin(async move {
                    *opened.lock().await = true;
                })
            }));
        }

        let mut tick = tokio::time::interval(std::time::Duration::from_millis(500));
        loop {
            tokio::select! {
                _ = stop_rx.changed() => {
                    if *stop_rx.borrow() { break; }
                }
                _ = tick.tick() => {
                    if !*opened.lock().await { continue; }
                    if dc.ready_state() != webrtc::data_channel::data_channel_state::RTCDataChannelState::Open {
                        continue;
                    }
                    match screen_spike::capture_rgba() {
                        Ok(frame) => {
                            if let Ok(jpeg) = encode_jpeg(&frame, 60) {
                                let msg = json!({
                                    "t": "jpeg",
                                    "w": frame.width,
                                    "h": frame.height,
                                    "b64": B64.encode(&jpeg),
                                });
                                let _ = dc.send(&Bytes::from(msg.to_string())).await;
                            }
                        }
                        Err(_) => {
                            // Transient capture errors: keep trying until stop.
                        }
                    }
                }
            }
        }
    });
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
    fn jpeg_roundtrip_size() {
        let frame = screen_spike::CaptureFrame {
            width: 2,
            height: 2,
            rgba: vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255],
        };
        let jpeg = encode_jpeg(&frame, 80).unwrap();
        assert!(jpeg.len() > 10);
        assert_eq!(&jpeg[0..2], &[0xff, 0xd8]);
    }
}
