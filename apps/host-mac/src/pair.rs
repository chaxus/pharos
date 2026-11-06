//! Mint a pairing token for `/vnext/ws?token=…` (SHA-256 room on the relay).

use anyhow::{bail, Result};
use sha2::{Digest, Sha256};

/// Cryptographic token for phone↔Mac pairing. Relay DO id = first 32 hex of SHA-256(token).
pub fn mint_token(bytes: usize) -> Result<String> {
    if !(8..=64).contains(&bytes) {
        bail!("token length must be 8..=64 bytes");
    }
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).map_err(|e| anyhow::anyhow!("getrandom: {e}"))?;
    Ok(hex_encode(&buf))
}

pub fn room_id_from_token(token: &str) -> String {
    let digest = Sha256::digest(token.as_bytes());
    hex_encode(&digest)[..32].to_string()
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mint_token_length_and_room() {
        let t = mint_token(16).unwrap();
        assert_eq!(t.len(), 32);
        assert!(t.chars().all(|c| c.is_ascii_hexdigit()));
        let room = room_id_from_token(&t);
        assert_eq!(room.len(), 32);
        // Matches Node `createHash('sha256').update(t).digest('hex').slice(0,32)`.
        assert_eq!(
            room_id_from_token("pair-test-token"),
            "1a24c9af60bae9d62f06f9d42bfedcee"
        );
    }
}
