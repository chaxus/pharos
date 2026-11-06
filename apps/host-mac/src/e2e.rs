//! Control-plane E2E: AES-256-GCM sealed frames (`vnext.sealed`).
//!
//! Key material is the pairing token (preferred) or `AGENTS_KEY` for echo smoke.
//! Connect with `room=<sha256(token)[:32]>` so the Worker never sees the raw token.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use anyhow::{bail, Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use hkdf::Hkdf;
use serde_json::{json, Value};
use sha2::Sha256;

const INFO: &[u8] = b"agents-vnext-e2e-v1";
const AAD: &[u8] = b"vnext.sealed.v1";

#[derive(Clone)]
pub struct E2eBox {
    key: [u8; 32],
}

impl E2eBox {
    pub fn derive(secret: &str) -> Result<Self> {
        if secret.is_empty() {
            bail!("e2e secret must not be empty");
        }
        // Explicit zero salt (32 bytes) so TS WebCrypto HKDF matches.
        let salt = [0u8; 32];
        let hk = Hkdf::<Sha256>::new(Some(&salt), secret.as_bytes());
        let mut key = [0u8; 32];
        hk.expand(INFO, &mut key)
            .map_err(|_| anyhow::anyhow!("hkdf expand failed"))?;
        Ok(Self { key })
    }

    pub fn seal_json(&self, inner: &Value) -> Result<Value> {
        let plaintext = serde_json::to_vec(inner).context("serialize inner")?;
        let mut nonce_bytes = [0u8; 12];
        getrandom::fill(&mut nonce_bytes).map_err(|e| anyhow::anyhow!("nonce: {e}"))?;
        let cipher = Aes256Gcm::new_from_slice(&self.key).context("aes key")?;
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ct = cipher
            .encrypt(
                nonce,
                aes_gcm::aead::Payload {
                    msg: &plaintext,
                    aad: AAD,
                },
            )
            .map_err(|_| anyhow::anyhow!("aes-gcm encrypt failed"))?;
        Ok(json!({
            "v": 1,
            "type": "vnext.sealed",
            "payload": {
                "alg": "AES-256-GCM",
                "nonce": B64.encode(nonce_bytes),
                "ciphertext": B64.encode(ct)
            }
        }))
    }

    pub fn open_json(&self, sealed: &Value) -> Result<Value> {
        if sealed.get("type").and_then(|t| t.as_str()) != Some("vnext.sealed") {
            bail!("not a sealed frame");
        }
        let nonce_b64 = sealed
            .pointer("/payload/nonce")
            .and_then(|v| v.as_str())
            .context("sealed nonce")?;
        let ct_b64 = sealed
            .pointer("/payload/ciphertext")
            .and_then(|v| v.as_str())
            .context("sealed ciphertext")?;
        let nonce_bytes = B64.decode(nonce_b64).context("decode nonce")?;
        let ct = B64.decode(ct_b64).context("decode ciphertext")?;
        if nonce_bytes.len() != 12 {
            bail!("nonce must be 12 bytes");
        }
        let cipher = Aes256Gcm::new_from_slice(&self.key).context("aes key")?;
        let nonce = Nonce::from_slice(&nonce_bytes);
        let plain = cipher
            .decrypt(
                nonce,
                aes_gcm::aead::Payload {
                    msg: &ct,
                    aad: AAD,
                },
            )
            .map_err(|_| anyhow::anyhow!("aes-gcm decrypt failed"))?;
        serde_json::from_slice(&plain).context("parse inner json")
    }
}

/// Whether this frame type stays cleartext on the wire (negotiation only).
pub fn is_cleartext_type(ty: &str) -> bool {
    ty == "vnext.hello"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_seal_open() {
        let box_ = E2eBox::derive("pair-test-token").unwrap();
        let inner = json!({"v":1,"type":"session.enqueue","payload":{"sessionId":"live","prompt":"hi"}});
        let sealed = box_.seal_json(&inner).unwrap();
        assert_eq!(sealed["type"], "vnext.sealed");
        let opened = box_.open_json(&sealed).unwrap();
        assert_eq!(opened, inner);
    }

    #[test]
    fn wrong_secret_fails() {
        let a = E2eBox::derive("alpha").unwrap();
        let b = E2eBox::derive("beta").unwrap();
        let sealed = a.seal_json(&json!({"v":1,"type":"x","payload":{}})).unwrap();
        assert!(b.open_json(&sealed).is_err());
    }
}
