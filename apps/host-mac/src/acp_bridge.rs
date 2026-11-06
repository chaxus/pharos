//! Spawn the Node ACP NDJSON helper and exchange session ops/events.

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

pub struct AcpBridge {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl AcpBridge {
    /// Locate `apps/cli/src/acp-bridge-main.ts` relative to this crate or `AGENTS_ACP_BRIDGE`.
    pub fn default_script() -> Result<PathBuf> {
        if let Ok(p) = std::env::var("AGENTS_ACP_BRIDGE") {
            return Ok(PathBuf::from(p));
        }
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let candidate = manifest.join("../cli/src/acp-bridge-main.ts");
        if candidate.is_file() {
            return Ok(candidate);
        }
        bail!("acp-bridge-main.ts not found; set AGENTS_ACP_BRIDGE");
    }

    pub async fn spawn(script: &Path) -> Result<Self> {
        // Resolve tsx from the CLI package so `node --import tsx` works when the host
        // binary's cwd is elsewhere (cargo run from apps/host-mac).
        let cli_dir = script
            .parent()
            .and_then(|p| p.parent())
            .map(Path::to_path_buf)
            .context("bridge script parent")?;
        let mut child = Command::new("node")
            .arg("--import")
            .arg("tsx")
            .arg(script)
            .current_dir(&cli_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .kill_on_drop(true)
            .spawn()
            .context("spawn acp-bridge")?;
        let stdin = child.stdin.take().context("bridge stdin")?;
        let stdout = BufReader::new(child.stdout.take().context("bridge stdout")?);
        Ok(Self {
            child,
            stdin,
            stdout,
        })
    }

    pub async fn send(&mut self, msg: Value) -> Result<()> {
        let mut line = msg.to_string();
        line.push('\n');
        self.stdin
            .write_all(line.as_bytes())
            .await
            .context("write bridge")?;
        self.stdin.flush().await?;
        Ok(())
    }

    pub async fn recv(&mut self) -> Result<Value> {
        let mut line = String::new();
        let n = self
            .stdout
            .read_line(&mut line)
            .await
            .context("read bridge")?;
        if n == 0 {
            bail!("bridge closed");
        }
        serde_json::from_str(line.trim()).context("parse bridge line")
    }

    pub async fn start_session(&mut self, session_id: &str, cwd: &Path, harness: Value) -> Result<()> {
        self.send(json!({
            "op": "start",
            "sessionId": session_id,
            "cwd": cwd,
            "harness": harness
        }))
        .await?;
        let ready = self.recv().await?;
        if ready.get("op").and_then(|v| v.as_str()) != Some("ready") {
            bail!("expected ready, got {ready}");
        }
        Ok(())
    }

    pub async fn start_fake_fixture(&mut self, fixture: &Path, cwd: &Path) -> Result<()> {
        self.start_session(
            "host-smoke",
            cwd,
            crate::config::fake_fixture_harness(fixture),
        )
        .await
    }

    pub async fn enqueue_until_result(&mut self, prompt: &str) -> Result<Vec<Value>> {
        self.send(json!({ "op": "enqueue", "prompt": prompt })).await?;
        let mut events = Vec::new();
        loop {
            let msg = self.recv().await?;
            let op = msg.get("op").and_then(|v| v.as_str()).unwrap_or("");
            if op == "error" {
                bail!("bridge error: {}", msg.get("message").unwrap_or(&json!(null)));
            }
            if op == "event" {
                let event = msg.get("event").cloned().unwrap_or(json!(null));
                events.push(event.clone());
                if event.get("kind").and_then(|v| v.as_str()) == Some("result") {
                    return Ok(events);
                }
            }
        }
    }

    pub async fn dispose(mut self) -> Result<()> {
        let _ = self.send(json!({ "op": "dispose" })).await;
        // Drop stdin so the helper's readline sees EOF if dispose races.
        drop(self.stdin);
        match tokio::time::timeout(std::time::Duration::from_secs(2), self.child.wait()).await {
            Ok(_) => Ok(()),
            Err(_) => {
                let _ = self.child.start_kill();
                let _ = self.child.wait().await;
                Ok(())
            }
        }
    }
}
