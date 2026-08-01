//! 多租户数据层：SQLite（bundled，静态二进制无系统依赖）。
//!
//! 两张表：用户 `users`（归属键 = OIDC 的 `sub`）、设备 `devices`（归属 + 令牌哈希）。
//! 令牌是高熵随机串，只存 SHA-256 哈希（无需 bcrypt/argon2，那是给低熵密码用的）。
//!
//! **谁能进由 IdP 决定**（在 IdP 里 provision 用户），中转不再维护白名单表：
//! 首次登录即 TOFU 建档（`ensure_user`），只受 `MAX_USERS` 配额约束。

use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS users (
  sub         TEXT PRIMARY KEY,             -- OIDC subject：IdP 的稳定用户 id，归属键
  label       TEXT NOT NULL DEFAULT '',     -- 展示名（email/用户名），仅 UI 用，不做判断
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  id          TEXT PRIMARY KEY,
  user_sub    TEXT NOT NULL,
  name        TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_sub);
";

pub struct Db {
    conn: Mutex<Connection>,
}

/// 令牌命中的设备归属信息（agent 鉴权后得到）。
pub struct DeviceRow {
    pub id: String,
    pub user: String,
    pub name: String,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

pub fn hash_token(t: &str) -> String {
    Sha256::digest(t.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn random_hex(n: usize) -> String {
    let mut buf = vec![0u8; n];
    getrandom::getrandom(&mut buf).expect("os rng");
    buf.iter().map(|b| format!("{b:02x}")).collect()
}

impl Db {
    pub fn open(path: &str) -> rusqlite::Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(SCHEMA)?;
        Ok(Self { conn: Mutex::new(conn) })
    }

    /// 首次登录建档 / 后续更新展示名。已存在则幂等；新建时受 `max` 配额约束。
    ///
    /// IdP 已经认过身份，这里只管"这个服务还收不收人"。
    pub fn ensure_user(&self, sub: &str, label: &str, max: usize) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        let exists = c.query_row("SELECT 1 FROM users WHERE sub=?1", params![sub], |_| Ok(())).is_ok();
        if exists {
            let _ = c.execute("UPDATE users SET label=?2 WHERE sub=?1", params![sub, label]);
            return Ok(());
        }
        let count: i64 = c.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)).unwrap_or(0);
        if count as usize >= max {
            return Err(format!("服务用户数已达上限 {max}"));
        }
        c.execute("INSERT INTO users(sub, label, created_at) VALUES(?1,?2,?3)", params![sub, label, now()])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn user_count(&self) -> i64 {
        self.conn.lock().unwrap().query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0)).unwrap_or(0)
    }

    pub fn user_exists(&self, sub: &str) -> bool {
        self.conn
            .lock()
            .unwrap()
            .query_row("SELECT 1 FROM users WHERE sub=?1", params![sub], |_| Ok(()))
            .is_ok()
    }

    /// 删用户，连带删其所有设备（令牌一并失效）。IdP 侧也要撤，否则下次登录会重新 TOFU 建档。
    pub fn remove_user(&self, sub: &str) -> Result<(), String> {
        let c = self.conn.lock().unwrap();
        c.execute("DELETE FROM devices WHERE user_sub=?1", params![sub]).map_err(|e| e.to_string())?;
        c.execute("DELETE FROM users WHERE sub=?1", params![sub]).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// 列用户：(sub, label)。
    pub fn list_users(&self) -> Vec<(String, String)> {
        let c = self.conn.lock().unwrap();
        let Ok(mut stmt) = c.prepare("SELECT sub, label FROM users ORDER BY created_at") else { return vec![] };
        let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) else {
            return vec![];
        };
        rows.filter_map(|x| x.ok()).collect()
    }

    pub fn device_count(&self, sub: &str) -> i64 {
        self.conn
            .lock()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM devices WHERE user_sub=?1", params![sub], |r| r.get(0))
            .unwrap_or(0)
    }

    /// 建设备：生成 deviceId + 明文令牌，只存哈希；返回 (deviceId, 明文令牌)（明文只此一次）。
    pub fn add_device(&self, sub: &str, name: &str, max: usize) -> Result<(String, String), String> {
        if !self.user_exists(sub) {
            return Err("用户不存在".into());
        }
        if self.device_count(sub) as usize >= max {
            return Err(format!("该用户设备数已达上限 {max}"));
        }
        let id = random_hex(8);
        let token = random_hex(24);
        let th = hash_token(&token);
        self.conn
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO devices(id, user_sub, name, token_hash, created_at) VALUES(?1,?2,?3,?4,?5)",
                params![id, sub, name, th, now()],
            )
            .map_err(|e| e.to_string())?;
        Ok((id, token))
    }

    pub fn remove_device(&self, id: &str) -> Result<(), String> {
        self.conn
            .lock()
            .unwrap()
            .execute("DELETE FROM devices WHERE id=?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// 设备自助删除：只删自己名下的；删到别人的（或不存在）报错而不是静默成功。
    pub fn remove_device_owned(&self, id: &str, sub: &str) -> Result<(), String> {
        let n = self
            .conn
            .lock()
            .unwrap()
            .execute("DELETE FROM devices WHERE id=?1 AND user_sub=?2", params![id, sub])
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("设备不存在或不属于你".into());
        }
        Ok(())
    }

    pub fn list_devices(&self, sub: &str) -> Vec<(String, String)> {
        let c = self.conn.lock().unwrap();
        let Ok(mut stmt) = c.prepare("SELECT id, name FROM devices WHERE user_sub=?1 ORDER BY created_at") else {
            return vec![];
        };
        let Ok(rows) = stmt.query_map(params![sub], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) else {
            return vec![];
        };
        rows.filter_map(|x| x.ok()).collect()
    }

    pub fn device_by_token(&self, token: &str) -> Option<DeviceRow> {
        let th = hash_token(token);
        self.conn
            .lock()
            .unwrap()
            .query_row("SELECT id, user_sub, name FROM devices WHERE token_hash=?1", params![th], |r| {
                Ok(DeviceRow { id: r.get(0)?, user: r.get(1)?, name: r.get(2)? })
            })
            .ok()
    }
}
