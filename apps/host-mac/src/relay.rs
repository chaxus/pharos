//! Outbound WebSocket client for the Cloudflare vNext control plane.

use anyhow::{bail, Context, Result};
use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{client::IntoClientRequest, http::HeaderValue, Message},
};
use url::Url;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Device,
    Client,
}

#[derive(Debug, Clone, Copy)]
pub enum RoomOrToken<'a> {
    Room(&'a str),
    Token(&'a str),
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Device => "device",
            Role::Client => "client",
        }
    }
}

/// Map an HTTPS (or HTTP) relay origin to the vNext WebSocket path.
///
/// `https://example.com` → `wss://example.com/vnext/ws`
/// Trailing slashes on the origin are ignored. An existing `/vnext/ws` path is kept.
pub fn vnext_ws_url(origin: &str) -> Result<String> {
    let trimmed = origin.trim().trim_end_matches('/');
    let mut u = Url::parse(trimmed).context("invalid relay url")?;
    match u.scheme() {
        "https" => {
            u.set_scheme("wss").ok();
        }
        "http" => {
            u.set_scheme("ws").ok();
        }
        "wss" | "ws" => {}
        other => bail!("unsupported relay scheme: {other}"),
    }
    if u.path() == "/" || u.path().is_empty() {
        u.set_path("/vnext/ws");
    } else if !u.path().ends_with("/vnext/ws") {
        let base = u.path().trim_end_matches('/');
        u.set_path(&format!("{base}/vnext/ws"));
    }
    Ok(u.to_string())
}

pub struct RelayConn {
    write: futures_util::stream::SplitSink<
        tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
        Message,
    >,
    read: futures_util::stream::SplitStream<
        tokio_tungstenite::WebSocketStream<
            tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
        >,
    >,
}

impl RelayConn {
    /// `room_or_token`: pass `RoomOrToken::Room("echo")` or `RoomOrToken::Token("…")`.
    pub async fn connect(origin: &str, key: &str, role: Role, room_or_token: RoomOrToken<'_>) -> Result<Self> {
        let mut ws = Url::parse(&vnext_ws_url(origin)?)?;
        {
            let mut q = ws.query_pairs_mut();
            q.append_pair("role", role.as_str());
            match room_or_token {
                RoomOrToken::Room(room) => {
                    q.append_pair("room", room);
                }
                RoomOrToken::Token(token) => {
                    q.append_pair("token", token);
                }
            }
        }

        let mut req = ws.as_str().into_client_request()?;
        req.headers_mut().insert(
            "x-agents-key",
            HeaderValue::from_str(key).context("invalid agents key for header")?,
        );

        let (stream, _) = connect_async(req)
            .await
            .context("websocket connect to vNext relay failed")?;
        let (write, read) = stream.split();
        Ok(Self { write, read })
    }

    pub async fn send_text(&mut self, text: &str) -> Result<()> {
        self.write
            .send(Message::Text(text.to_owned().into()))
            .await
            .context("send")?;
        Ok(())
    }

    pub async fn recv_text(&mut self) -> Result<Option<String>> {
        while let Some(msg) = self.read.next().await {
            let msg = msg.context("recv")?;
            match msg {
                Message::Text(t) => return Ok(Some(t.to_string())),
                Message::Ping(_) | Message::Pong(_) | Message::Frame(_) => continue,
                Message::Binary(_) => continue,
                Message::Close(_) => return Ok(None),
            }
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vnext_ws_url_https_origin() {
        assert_eq!(
            vnext_ws_url("https://example.com").unwrap(),
            "wss://example.com/vnext/ws"
        );
    }

    #[test]
    fn vnext_ws_url_http_origin() {
        assert_eq!(
            vnext_ws_url("http://127.0.0.1:8787").unwrap(),
            "ws://127.0.0.1:8787/vnext/ws"
        );
    }

    #[test]
    fn vnext_ws_url_strips_trailing_slash() {
        assert_eq!(
            vnext_ws_url("https://example.com/").unwrap(),
            "wss://example.com/vnext/ws"
        );
    }
}
