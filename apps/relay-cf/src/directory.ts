/**
 * Directory — accounts, devices and pairing codes. One instance for the whole deployment.
 *
 * A single Durable Object rather than D1, and the reason is the constraint that keeps
 * winning arguments in this project: **a fork deploys with one command**. D1 would mean
 * `wrangler d1 create` plus pasting a database id into config before anything runs. A
 * Durable Object namespace is already bound, so this costs a class and a migration tag.
 *
 * The usual objection to a single instance is that it becomes a bottleneck. It does not,
 * here, and the shape of the traffic is why: writes happen when a device is paired or
 * revoked (rare), and reads happen when a device connects (once per process start, plus
 * reconnects). Against the ~1,000-active-user ceiling this deployment has already been
 * costed against, that is a rounding error.
 *
 * If that ever stops being true, everything in this file is reachable only through
 * `accounts.ts`, so moving to D1 replaces one file rather than rewriting callers.
 *
 * **Tokens are stored hashed.** They are high-entropy random strings, so SHA-256 is enough —
 * there is nothing to brute-force — but a directory dump must not hand anyone a working
 * device credential.
 */
import { DurableObject } from 'cloudflare:workers';
import {
  addPasskeySql,
  consumePasskeyChallengeSql,
  deletePasskeySql,
  getPasskeySql,
  listPasskeysSql,
  PASSKEY_SCHEMA_SQL,
  savePasskeyChallengeSql,
  updatePasskeySignCountSql,
} from './passkey-store.ts';

/** Device tokens a user may hold at once. Bounds abuse, not disk. */
const DEFAULT_DEVICE_QUOTA = 5;
/** A pairing code is useless after this; short because it is typed by hand. */
export const PAIRING_TTL_MS = 10 * 60_000;

export interface UserRow {
  id: string;
  handle: string;
  createdAt: number;
  status: 'active' | 'blocked';
  deviceQuota: number;
}

export interface DeviceRow {
  id: string;
  userId: string;
  name: string;
  createdAt: number;
  lastSeen: number | null;
  revokedAt: number | null;
}

/** What a CLI socket proved by presenting its token. */
export interface DeviceIdentity {
  userId: string;
  deviceId: string;
  name: string;
}

export interface PairingView {
  userCode: string;
  deviceName: string;
  originIp: string | null;
  status: 'pending' | 'approved' | 'denied' | 'claimed';
  expiresAt: number;
}

export interface SubAccountSummary {
  id: string;
  userId: string;
  handle: string;
  createdAt: number;
  deviceCount: number;
}

export interface AccountKeyIdentity {
  userId: string;
  handle: string;
}

/** Result of exchanging a device code, or why it failed. */
export type ClaimResult =
  | { ok: true; deviceId: string; token: string; userId: string }
  | { ok: false; reason: 'pending' | 'denied' | 'expired' | 'unknown' | 'quota' };

export class Directory extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          handle TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          device_quota INTEGER NOT NULL DEFAULT ${DEFAULT_DEVICE_QUOTA}
        );
        CREATE TABLE IF NOT EXISTS devices (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          created_at INTEGER NOT NULL,
          last_seen INTEGER,
          revoked_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS devices_by_user ON devices(user_id);
        CREATE TABLE IF NOT EXISTS pairings (
          device_code_hash TEXT PRIMARY KEY,
          user_code TEXT NOT NULL UNIQUE,
          device_name TEXT NOT NULL,
          origin_ip TEXT,
          user_id TEXT,
          device_id TEXT,
          status TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS account_keys (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          handle TEXT NOT NULL,
          key_hash TEXT NOT NULL UNIQUE,
          created_at INTEGER NOT NULL,
          revoked_at INTEGER
        );
        CREATE INDEX IF NOT EXISTS account_keys_by_user ON account_keys(user_id);
        CREATE TABLE IF NOT EXISTS magic_logins (
          code_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          used_at INTEGER
        );
        ${PASSKEY_SCHEMA_SQL}
      `);
    });
  }

  // ── Users ─────────────────────────────────────────────────────────────
  /**
   * First sight of an identity creates it; later sights only refresh the display name.
   *
   * `maxUsers` is checked only on that first sight — an existing user refreshing their
   * session never gets turned away by a cap that was meant to bound *registration*, not
   * continued use. The check and the insert happen in the same call with no `await` between
   * them and their own storage read, so two near-simultaneous first sights of two different
   * new identities can't both slip in under the cap: this Durable Object processes one
   * request at a time, so there is no window for them to interleave.
   */
  async upsertUser(id: string, handle: string, maxUsers: number): Promise<UserRow | null> {
    const sql = this.ctx.storage.sql;
    const existing = await this.user(id);
    if (!existing) {
      const count = sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM users`).one().n;
      if (count >= maxUsers) return null;
    }
    sql.exec(
      `INSERT INTO users (id, handle, created_at) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET handle = excluded.handle`,
      id,
      handle,
      Date.now(),
    );
    return (await this.user(id))!;
  }

  /**
   * Account deletion, the real kind: the row and every device it owns, gone — not
   * deactivated, not tombstoned. `revoke()` tombstones because a device's token hash must
   * stay taken so a stolen token can't resolve again; a deleted account has no live tokens
   * left to protect, so there is nothing tombstoning would buy here.
   *
   * Does **not** touch `pairings` — an in-flight pairing for a deleted account is already
   * unusable (claim() requires an approved `user_id` and there's nothing checking that id
   * still exists in `users`, but a device paired to a vanished account would simply have no
   * account behind its token, same as any other bad token), and pairing rows are already
   * short-lived (PAIRING_TTL_MS) so leaving one to expire naturally costs nothing.
   */
  async deleteUser(id: string): Promise<void> {
    const sql = this.ctx.storage.sql;
    sql.exec(`UPDATE account_keys SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL`, Date.now(), id);
    sql.exec(`DELETE FROM devices WHERE user_id = ?`, id);
    sql.exec(`DELETE FROM users WHERE id = ?`, id);
  }

  // ── Built-in sub-accounts (key-authenticated, no external SSO required) ─
  async createAccount(
    userId: string,
    handle: string,
    keyId: string,
    keyHash: string,
    maxUsers: number,
  ): Promise<SubAccountSummary | null> {
    const sql = this.ctx.storage.sql;
    const count = sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM users`).one().n;
    if (count >= maxUsers) return null;
    const now = Date.now();
    sql.exec(`INSERT INTO users (id, handle, created_at) VALUES (?, ?, ?)`, userId, handle, now);
    sql.exec(
      `INSERT INTO account_keys (id, user_id, handle, key_hash, created_at) VALUES (?, ?, ?, ?, ?)`,
      keyId,
      userId,
      handle,
      keyHash,
      now,
    );
    return { id: keyId, userId, handle, createdAt: now, deviceCount: 0 };
  }

  async listAccounts(): Promise<SubAccountSummary[]> {
    return this.ctx.storage.sql
      .exec<{
        id: string;
        user_id: string;
        handle: string;
        created_at: number;
        device_count: number;
      }>(
        `SELECT ak.id, ak.user_id, ak.handle, ak.created_at,
                (SELECT COUNT(*) FROM devices d WHERE d.user_id = ak.user_id AND d.revoked_at IS NULL) AS device_count
         FROM account_keys ak
         INNER JOIN users u ON u.id = ak.user_id
         WHERE ak.revoked_at IS NULL AND u.status = 'active'
         ORDER BY ak.created_at DESC`,
      )
      .toArray()
      .map((r) => ({
        id: r.id,
        userId: r.user_id,
        handle: r.handle,
        createdAt: r.created_at,
        deviceCount: r.device_count,
      }));
  }

  async identifyAccountKey(keyHash: string): Promise<AccountKeyIdentity | null> {
    const rows = this.ctx.storage.sql
      .exec<{ user_id: string; handle: string }>(
        `SELECT ak.user_id, ak.handle
         FROM account_keys ak
         INNER JOIN users u ON u.id = ak.user_id
         WHERE ak.key_hash = ? AND ak.revoked_at IS NULL AND u.status = 'active'`,
        keyHash,
      )
      .toArray();
    const r = rows[0];
    return r ? { userId: r.user_id, handle: r.handle } : null;
  }

  // ── One-time magic login codes (`agents open`) ────────────────────────
  async createMagicLogin(codeHash: string, userId: string, ttlMs = 60_000): Promise<void> {
    const now = Date.now();
    this.ctx.storage.sql.exec(`DELETE FROM magic_logins WHERE expires_at < ? OR used_at IS NOT NULL`, now);
    this.ctx.storage.sql.exec(
      `INSERT INTO magic_logins (code_hash, user_id, expires_at) VALUES (?, ?, ?)`,
      codeHash,
      userId,
      now + ttlMs,
    );
  }

  /** Atomically consume a one-time magic code. Returns userId once, then null forever. */
  async redeemMagicLogin(codeHash: string): Promise<string | null> {
    const now = Date.now();
    const rows = this.ctx.storage.sql
      .exec<{ user_id: string }>(
        `SELECT user_id FROM magic_logins WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`,
        codeHash,
        now,
      )
      .toArray();
    const r = rows[0];
    if (!r) return null;
    const cursor = this.ctx.storage.sql.exec(
      `UPDATE magic_logins SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`,
      now,
      codeHash,
      now,
    );
    return cursor.rowsWritten === 1 ? r.user_id : null;
  }

  // ── WebAuthn Passkeys ─────────────────────────────────────────────────
  async savePasskeyChallenge(challenge: string, purpose: 'register' | 'login', userId: string | null) {
    savePasskeyChallengeSql(this.ctx.storage.sql, challenge, purpose, userId);
  }
  async consumePasskeyChallenge(challenge: string, purpose: 'register' | 'login') {
    return consumePasskeyChallengeSql(this.ctx.storage.sql, challenge, purpose);
  }
  async addPasskey(credentialId: string, userId: string, publicKeySpki: string, label: string) {
    addPasskeySql(this.ctx.storage.sql, credentialId, userId, publicKeySpki, label);
  }
  async getPasskey(credentialId: string) {
    return getPasskeySql(this.ctx.storage.sql, credentialId);
  }
  async updatePasskeySignCount(credentialId: string, signCount: number) {
    updatePasskeySignCountSql(this.ctx.storage.sql, credentialId, signCount);
  }
  async listPasskeys(userId: string) {
    return listPasskeysSql(this.ctx.storage.sql, userId);
  }
  async deletePasskey(credentialId: string, userId: string) {
    return deletePasskeySql(this.ctx.storage.sql, credentialId, userId);
  }

  async user(id: string): Promise<UserRow | null> {
    const rows = this.ctx.storage.sql
      .exec<{
        id: string;
        handle: string;
        created_at: number;
        status: string;
        device_quota: number;
      }>(`SELECT id, handle, created_at, status, device_quota FROM users WHERE id = ?`, id)
      .toArray();
    const r = rows[0];
    return r
      ? {
          id: r.id,
          handle: r.handle,
          createdAt: r.created_at,
          status: r.status as 'active' | 'blocked',
          deviceQuota: r.device_quota,
        }
      : null;
  }

  // ── Devices ───────────────────────────────────────────────────────────
  async devices(userId: string): Promise<DeviceRow[]> {
    return this.ctx.storage.sql
      .exec<{
        id: string;
        user_id: string;
        name: string;
        created_at: number;
        last_seen: number | null;
        revoked_at: number | null;
      }>(
        `SELECT id, user_id, name, created_at, last_seen, revoked_at FROM devices
         WHERE user_id = ? AND revoked_at IS NULL ORDER BY created_at`,
        userId,
      )
      .toArray()
      .map((d) => ({
        id: d.id,
        userId: d.user_id,
        name: d.name,
        createdAt: d.created_at,
        lastSeen: d.last_seen,
        revokedAt: d.revoked_at,
      }));
  }

  /**
   * Resolve a presented token to the device it belongs to.
   *
   * **This is what makes deviceId trustworthy.** Before device tokens the id came from the
   * connection's query string, so within a tenant one machine could claim to be another;
   * now it comes from the record the token unlocks and the client cannot influence it.
   * Revoked devices resolve to null, which is what makes revocation take effect at once.
   */
  async identify(tokenHash: string): Promise<DeviceIdentity | null> {
    const rows = this.ctx.storage.sql
      .exec<{ id: string; user_id: string; name: string }>(
        `SELECT id, user_id, name FROM devices WHERE token_hash = ? AND revoked_at IS NULL`,
        tokenHash,
      )
      .toArray();
    const d = rows[0];
    if (!d) return null;
    this.ctx.storage.sql.exec(`UPDATE devices SET last_seen = ? WHERE id = ?`, Date.now(), d.id);
    return { userId: d.user_id, deviceId: d.id, name: d.name };
  }

  /** Revoking is a tombstone, not a delete: the token hash must stay taken so it cannot resolve. */
  async revoke(userId: string, deviceId: string): Promise<boolean> {
    const cursor = this.ctx.storage.sql.exec(
      `UPDATE devices SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
      Date.now(),
      deviceId,
      userId,
    );
    // rowsWritten lives on the cursor, not the store, and is 0 when the WHERE matched
    // nothing — which is exactly "that device is not yours, or already revoked".
    return cursor.rowsWritten > 0;
  }

  // ── Pairing (RFC 8628 shaped) ─────────────────────────────────────────
  async startPairing(
    deviceCodeHash: string,
    userCode: string,
    deviceName: string,
    originIp: string | null,
  ): Promise<void> {
    const now = Date.now();
    this.ctx.storage.sql.exec(`DELETE FROM pairings WHERE expires_at < ?`, now);
    this.ctx.storage.sql.exec(
      `INSERT INTO pairings (device_code_hash, user_code, device_name, origin_ip, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
      deviceCodeHash,
      userCode,
      deviceName,
      originIp,
      now + PAIRING_TTL_MS,
      now,
    );
  }

  /** What the approval page shows. Never returns an expired or already-used code. */
  async pairingByUserCode(userCode: string): Promise<PairingView | null> {
    const rows = this.ctx.storage.sql
      .exec<{
        user_code: string;
        device_name: string;
        origin_ip: string | null;
        status: string;
        expires_at: number;
      }>(
        `SELECT user_code, device_name, origin_ip, status, expires_at FROM pairings
         WHERE user_code = ? AND status = 'pending' AND expires_at > ?`,
        userCode,
        Date.now(),
      )
      .toArray();
    const p = rows[0];
    return p
      ? {
          userCode: p.user_code,
          deviceName: p.device_name,
          originIp: p.origin_ip,
          status: p.status as PairingView['status'],
          expiresAt: p.expires_at,
        }
      : null;
  }

  async decidePairing(userCode: string, userId: string, approve: boolean): Promise<boolean> {
    const cursor = this.ctx.storage.sql.exec(
      `UPDATE pairings SET status = ?, user_id = ? WHERE user_code = ? AND status = 'pending' AND expires_at > ?`,
      approve ? 'approved' : 'denied',
      userId,
      userCode,
      Date.now(),
    );
    // 0 rows means the code was already decided, already claimed, or has expired.
    return cursor.rowsWritten > 0;
  }

  /**
   * The device redeeming its code. Mints the token and marks the pairing `claimed`.
   *
   * `claimed` rather than deleting the row: a replayed code must be answerable as "already
   * used" instead of "never existed", or a device that lost the response has no way to tell
   * a duplicate from a typo.
   */
  async claim(deviceCodeHash: string, tokenHash: string, token: string): Promise<ClaimResult> {
    const sql = this.ctx.storage.sql;
    const rows = sql
      .exec<{ status: string; user_id: string | null; device_name: string; expires_at: number }>(
        `SELECT status, user_id, device_name, expires_at FROM pairings WHERE device_code_hash = ?`,
        deviceCodeHash,
      )
      .toArray();
    const p = rows[0];
    if (!p) return { ok: false, reason: 'unknown' };
    if (p.expires_at <= Date.now()) return { ok: false, reason: 'expired' };
    if (p.status === 'denied') return { ok: false, reason: 'denied' };
    if (p.status !== 'approved' || !p.user_id) return { ok: false, reason: 'pending' };

    const used = sql
      .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM devices WHERE user_id = ? AND revoked_at IS NULL`, p.user_id)
      .one().n;
    const quota = (await this.user(p.user_id))?.deviceQuota ?? DEFAULT_DEVICE_QUOTA;
    if (used >= quota) return { ok: false, reason: 'quota' };

    const deviceId = crypto.randomUUID();
    sql.exec(
      `INSERT INTO devices (id, user_id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)`,
      deviceId,
      p.user_id,
      p.device_name,
      tokenHash,
      Date.now(),
    );
    sql.exec(
      `UPDATE pairings SET status = 'claimed', device_id = ? WHERE device_code_hash = ?`,
      deviceId,
      deviceCodeHash,
    );
    return { ok: true, deviceId, token, userId: p.user_id };
  }
}
