//! Read `~/.config/agents/config.json` harness entries (credentials stay on device).

use anyhow::{bail, Context, Result};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Deserialize)]
struct AgentsConfig {
    #[serde(default)]
    harnesses: Map<String, Value>,
}

/// Default path: `$HOME/.config/agents/config.json` (or `AGENTS_CONFIG`).
pub fn default_config_path() -> Result<PathBuf> {
    if let Ok(p) = std::env::var("AGENTS_CONFIG") {
        return Ok(PathBuf::from(p));
    }
    let home = std::env::var("HOME").context("HOME is unset")?;
    Ok(PathBuf::from(home).join(".config/agents/config.json"))
}

/// Load one harness object suitable for the ACP bridge `start` op.
pub fn load_harness(config_path: &Path, name: &str) -> Result<Value> {
    let raw = fs::read_to_string(config_path)
        .with_context(|| format!("read {}", config_path.display()))?;
    let cfg: AgentsConfig = serde_json::from_str(&raw).context("parse agents config")?;
    let harness = cfg
        .harnesses
        .get(name)
        .cloned()
        .with_context(|| format!("harness `{name}` not in {}", config_path.display()))?;
    if harness.get("command").and_then(|c| c.as_str()).is_none() {
        bail!("harness `{name}` is missing command");
    }
    Ok(harness)
}

/// Build the fake-ACP fixture harness used by smoke / default session-run.
pub fn fake_fixture_harness(fixture: &Path) -> Value {
    json!({
        "command": "node",
        "args": [fixture]
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn load_harness_reads_command() {
        let dir = std::env::temp_dir().join(format!("agents-host-cfg-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("config.json");
        let mut f = fs::File::create(&path).unwrap();
        write!(
            f,
            r#"{{"url":"http://x","harnesses":{{"dsh":{{"command":"npx","args":["-y","@deepseek-ai/dsh"]}}}}}}"#
        )
        .unwrap();
        let h = load_harness(&path, "dsh").unwrap();
        assert_eq!(h["command"], "npx");
        let _ = fs::remove_dir_all(&dir);
    }
}
