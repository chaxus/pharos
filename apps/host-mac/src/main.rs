//! macOS host daemon entry — Phase 0: relay ping against `/vnext/ws`.

mod acp_bridge;
mod config;
mod e2e;
mod media;
mod pair;
mod relay;
mod screen_spike;
mod session_loop;

use acp_bridge::AcpBridge;
use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand};
use relay::{RelayConn, Role, RoomOrToken};
use session_loop::{run_session_loop, SessionLoopOpts};
use std::path::PathBuf;
use std::time::Duration;

fn default_relay_url() -> String {
    std::env::var("AGENTS_RELAY_URL").unwrap_or_else(|_| "http://127.0.0.1:8787".into())
}

fn default_agents_key() -> String {
    std::env::var("AGENTS_KEY").unwrap_or_default()
}

#[derive(Parser, Debug)]
#[command(name = "agents-host", about = "macOS host for agents (DeepSeek ACP + remote screen)")]
struct Cli {
    #[command(subcommand)]
    cmd: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Connect as device, send a ping, print the first echoed reply (needs a client peer or echo loop).
    RelayPing {
        /// Relay origin, e.g. https://agents.example.com or http://127.0.0.1:8787
        #[arg(long, default_value_t = default_relay_url())]
        url: String,
        /// Shared AGENTS_KEY (prefer env AGENTS_KEY; never commit).
        #[arg(long, default_value_t = default_agents_key())]
        key: String,
        /// Room name (default echo). Ignored when --token is set.
        #[arg(long, default_value = "echo")]
        room: String,
        /// Pairing token (SHA-256 room). Prefer this over --room for real pairs.
        #[arg(long)]
        token: Option<String>,
        /// Text to send.
        #[arg(long, default_value = "ping")]
        message: String,
        /// Also open a second local client in-process to receive the echo (self-test).
        #[arg(long, default_value_t = true)]
        self_pair: bool,
    },
    /// Drive the Node ACP bridge against the fake ACP fixture (no DeepSeek network).
    AcpSmoke {
        /// Path to fake-acp-agent.mjs (defaults to apps/cli test fixture).
        #[arg(long)]
        fixture: Option<PathBuf>,
        /// Working directory for the harness.
        #[arg(long, default_value = ".")]
        cwd: PathBuf,
    },
    /// Capture one ScreenCaptureKit frame to a PNG (macOS; needs Screen Recording).
    ScreenSpike {
        /// Output path (default /tmp/agents-host-spike.png).
        #[arg(long, default_value = "/tmp/agents-host-spike.png")]
        out: PathBuf,
    },
    /// Mint a pairing token (print token + derived room id for `/vnext/ws?token=`).
    Pair {
        /// Random bytes in the token (hex length = 2× this). Default 16 → 32 hex chars.
        #[arg(long, default_value_t = 16)]
        bytes: usize,
    },
    /// Host an ACP session and fan events to vNext clients (phone/nsh).
    SessionRun {
        #[arg(long, default_value_t = default_relay_url())]
        url: String,
        #[arg(long, default_value_t = default_agents_key())]
        key: String,
        #[arg(long, default_value = "echo")]
        room: String,
        #[arg(long)]
        token: Option<String>,
        /// Fake ACP fixture path (default). Ignored when `--harness` is set.
        #[arg(long)]
        fixture: Option<PathBuf>,
        /// Named harness from `~/.config/agents/config.json` (e.g. `dsh`).
        #[arg(long)]
        harness: Option<String>,
        #[arg(long, default_value = ".")]
        cwd: PathBuf,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    match cli.cmd {
        Commands::RelayPing {
            url,
            key,
            room,
            token,
            message,
            self_pair,
        } => {
            let room_or_token = match token.as_deref() {
                Some(t) => RoomOrToken::Token(t),
                None => RoomOrToken::Room(&room),
            };
            relay_ping(&url, &key, room_or_token, &message, self_pair).await
        }
        Commands::AcpSmoke { fixture, cwd } => acp_smoke(fixture, cwd).await,
        Commands::ScreenSpike { out } => {
            let info = screen_spike::capture_png(&out)?;
            println!("wrote {} ({}x{})", out.display(), info.width, info.height);
            Ok(())
        }
        Commands::Pair { bytes } => {
            let token = pair::mint_token(bytes)?;
            let room = pair::room_id_from_token(&token);
            println!("token={token}");
            println!("room={room}");
            println!("host:  agents-host session-run --token {token}");
            println!("phone: paste the same token into nsh (used as E2E key; wire uses room=)");
            Ok(())
        }
        Commands::SessionRun {
            url,
            key,
            room,
            token,
            fixture,
            harness,
            cwd,
        } => {
            if key.is_empty() {
                bail!("AGENTS_KEY / --key must not be empty");
            }
            // Prefer pairing token as E2E secret; connect via room=hash so the Worker
            // never sees the raw token on the query string.
            let room_owned;
            let (room_or_token, e2e_secret) = if let Some(t) = token.as_deref() {
                room_owned = pair::room_id_from_token(t);
                (RoomOrToken::Room(&room_owned), t)
            } else {
                (RoomOrToken::Room(&room), key.as_str())
            };
            let harness_json = if let Some(name) = harness.as_deref() {
                let cfg = config::default_config_path()?;
                println!("session-run harness={name} from {}", cfg.display());
                config::load_harness(&cfg, name)?
            } else {
                let fixture = fixture.unwrap_or_else(|| {
                    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                        .join("../cli/test/fixtures/fake-acp-agent.mjs")
                });
                println!("session-run fake fixture {}", fixture.display());
                config::fake_fixture_harness(&fixture)
            };
            println!("session-run e2e=on listening on relay; send session.enqueue from the client");
            run_session_loop(SessionLoopOpts {
                url: &url,
                key: &key,
                room_or_token,
                e2e_secret,
                harness: harness_json,
                cwd: &cwd,
            })
            .await
        }
    }
}

async fn acp_smoke(fixture: Option<PathBuf>, cwd: PathBuf) -> Result<()> {
    let script = AcpBridge::default_script()?;
    let fixture = fixture.unwrap_or_else(|| {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../cli/test/fixtures/fake-acp-agent.mjs")
    });
    let mut bridge = AcpBridge::spawn(&script).await?;
    bridge.start_fake_fixture(&fixture, &cwd).await?;
    let events = bridge.enqueue_until_result("say text").await?;
    let text: String = events
        .iter()
        .filter(|e| e.get("kind").and_then(|k| k.as_str()) == Some("text"))
        .filter_map(|e| e.get("text").and_then(|t| t.as_str()))
        .collect();
    if !text.contains("hello world") {
        bail!("expected hello world in text events, got {text:?}");
    }
    println!("acp-smoke ok: {text}");
    bridge.dispose().await?;
    Ok(())
}

async fn relay_ping(
    url: &str,
    key: &str,
    room_or_token: RoomOrToken<'_>,
    message: &str,
    self_pair: bool,
) -> Result<()> {
    if key.is_empty() {
        bail!("AGENTS_KEY / --key must not be empty");
    }

    let mut device = RelayConn::connect(url, key, Role::Device, room_or_token).await?;
    let mut client = if self_pair {
        Some(RelayConn::connect(url, key, Role::Client, room_or_token).await?)
    } else {
        None
    };

    device.send_text(message).await?;

    if let Some(ref mut client) = client {
        let reply = tokio::time::timeout(Duration::from_secs(5), client.recv_text())
            .await
            .context("timed out waiting for echo")?
            .context("client closed before echo")?;
        match reply {
            Some(text) => {
                println!("{text}");
                Ok(())
            }
            None => bail!("client socket closed without message"),
        }
    } else {
        println!("sent {message}; waiting disabled (--self-pair=false)");
        Ok(())
    }
}
