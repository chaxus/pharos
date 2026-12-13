/**
 * SQLite storage helpers for WebAuthn Passkeys inside the Directory Durable Object.
 * Kept in a separate module so directory.ts stays concise and under the 500-line limit.
 */

export interface StoredPasskey {
  credentialId: string;
  userId: string;
  publicKeySpki: string;
  signCount: number;
}

export interface PasskeySummary {
  credentialId: string;
  label: string;
  createdAt: number;
}

export const PASSKEY_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS passkeys (
    credential_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    public_key_spki TEXT NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS passkeys_by_user ON passkeys(user_id);
  CREATE TABLE IF NOT EXISTS passkey_challenges (
    challenge TEXT PRIMARY KEY,
    user_id TEXT,
    purpose TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`;

export function savePasskeyChallengeSql(
  sql: SqlStorage,
  challenge: string,
  purpose: 'register' | 'login',
  userId: string | null,
): void {
  const now = Date.now();
  sql.exec(`DELETE FROM passkey_challenges WHERE expires_at < ?`, now);
  sql.exec(
    `INSERT INTO passkey_challenges (challenge, user_id, purpose, expires_at) VALUES (?, ?, ?, ?)`,
    challenge,
    userId,
    purpose,
    now + 120_000,
  );
}

export function consumePasskeyChallengeSql(
  sql: SqlStorage,
  challenge: string,
  purpose: 'register' | 'login',
): { userId: string | null } | null {
  const now = Date.now();
  const row = sql
    .exec<{ user_id: string | null }>(
      `SELECT user_id FROM passkey_challenges WHERE challenge = ? AND purpose = ? AND expires_at > ?`,
      challenge,
      purpose,
      now,
    )
    .toArray()[0];
  if (!row) return null;
  const del = sql.exec(`DELETE FROM passkey_challenges WHERE challenge = ?`, challenge);
  return del.rowsWritten === 1 ? { userId: row.user_id } : null;
}

export function addPasskeySql(
  sql: SqlStorage,
  credentialId: string,
  userId: string,
  publicKeySpki: string,
  label: string,
): void {
  sql.exec(
    `INSERT OR REPLACE INTO passkeys (credential_id, user_id, public_key_spki, sign_count, label, created_at)
     VALUES (?, ?, ?, 0, ?, ?)`,
    credentialId,
    userId,
    publicKeySpki,
    label.slice(0, 64) || 'Passkey',
    Date.now(),
  );
}

export function getPasskeySql(sql: SqlStorage, credentialId: string): StoredPasskey | null {
  const r = sql
    .exec<{ credential_id: string; user_id: string; public_key_spki: string; sign_count: number }>(
      `SELECT credential_id, user_id, public_key_spki, sign_count FROM passkeys WHERE credential_id = ?`,
      credentialId,
    )
    .toArray()[0];
  return r
    ? { credentialId: r.credential_id, userId: r.user_id, publicKeySpki: r.public_key_spki, signCount: r.sign_count }
    : null;
}

export function updatePasskeySignCountSql(sql: SqlStorage, credentialId: string, signCount: number): void {
  sql.exec(`UPDATE passkeys SET sign_count = ? WHERE credential_id = ?`, signCount, credentialId);
}

export function listPasskeysSql(sql: SqlStorage, userId: string): PasskeySummary[] {
  return sql
    .exec<{ credential_id: string; label: string; created_at: number }>(
      `SELECT credential_id, label, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at DESC`,
      userId,
    )
    .toArray()
    .map((r) => ({ credentialId: r.credential_id, label: r.label, createdAt: r.created_at }));
}

export function deletePasskeySql(sql: SqlStorage, credentialId: string, userId: string): boolean {
  const r = sql.exec(`DELETE FROM passkeys WHERE credential_id = ? AND user_id = ?`, credentialId, userId);
  return r.rowsWritten > 0;
}
