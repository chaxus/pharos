/**
 * The only way the rest of the Worker touches the directory.
 *
 * Everything that mints or hashes a credential lives here, so there is exactly one place to
 * read when asking "what does a device token look like, and what is stored". The storage
 * behind it is a Durable Object today (see directory.ts) and could become D1 without any
 * caller noticing.
 */
import type { Directory, ClaimResult, DeviceRow, PairingView, SubAccountSummary } from './directory.ts';
import { secureRandomString } from 'ranuts/utils';

/**
 * Alphabet for the code a human retypes: no 0/O/1/I/L.
 *
 * 8 characters from 30 symbols is ~10^11 combinations, which — together with the 10-minute
 * expiry and the rate limit on the approval endpoint — is what stops someone guessing a
 * pending code and attaching *their* machine to *your* account.
 */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const USER_CODE_LEN = 8;

/** Greppable by secret scanners, and obvious in a config file. */
const TOKEN_PREFIX = 'agt_';
/** Built-in sub-account access key prefix (distinct from device tokens & owner key). */
export const ACCOUNT_KEY_PREFIX = 'phk_';
/** One-time 60-second magic login code prefix (`agents open`). */
export const MAGIC_CODE_PREFIX = 'phm_';

export interface Env {
  DIRECTORY: DurableObjectNamespace<Directory>;
  /**
   * Cap on distinct registered accounts. Unset or non-numeric falls back to DEFAULT_MAX_USERS —
   * this is the "invite-scale" default from the multi-tenant plan (changelog §10), not a
   * production-ready public-registration number. A deployment that wants more sets the var.
   */
  MAX_USERS?: string;
}

/** Applies when MAX_USERS is unset. Small on purpose — see the Env doc above. */
const DEFAULT_MAX_USERS = 20;

function directory(env: Env): DurableObjectStub<Directory> {
  // One instance, deliberately — see the note at the top of directory.ts.
  return env.DIRECTORY.getByName('directory');
}

/** `WXYZ-1234` — hyphenated because people read it aloud and type it wrong otherwise. */
export function newUserCode(): string {
  const raw = secureRandomString(USER_CODE_LEN, CODE_ALPHABET);
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

export function newDeviceCode(): string {
  return secureRandomString(43, 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
}

export function newDeviceToken(): string {
  return TOKEN_PREFIX + secureRandomString(43, 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
}

export function newAccountKey(): string {
  return ACCOUNT_KEY_PREFIX + secureRandomString(43, 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
}

/** Only hashes are stored. Random 43-char secrets need no KDF — there is nothing to guess. */
export async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ── Users ───────────────────────────────────────────────────────────────
/** Returns null when this would be a new registration past MAX_USERS. */
export function upsertUser(env: Env, id: string, handle: string) {
  const maxUsers = Number(env.MAX_USERS ?? DEFAULT_MAX_USERS);
  return directory(env).upsertUser(
    id,
    handle,
    Number.isFinite(maxUsers) && maxUsers > 0 ? maxUsers : DEFAULT_MAX_USERS,
  );
}

export function getUser(env: Env, id: string) {
  return directory(env).user(id);
}

/** Directory half of account deletion. The Hub half (session/event storage) is a separate RPC — see index.ts. */
export function deleteUser(env: Env, id: string) {
  return directory(env).deleteUser(id);
}

// ── Built-in sub-accounts (no external SSO required) ────────────────────
export interface CreatedSubAccount extends SubAccountSummary {
  key: string;
}

export async function createSubAccount(env: Env, handle: string): Promise<CreatedSubAccount | null> {
  const maxUsers = Number(env.MAX_USERS ?? DEFAULT_MAX_USERS);
  const cap = Number.isFinite(maxUsers) && maxUsers > 0 ? maxUsers : DEFAULT_MAX_USERS;
  const userId = `acct:${crypto.randomUUID()}`;
  const keyId = crypto.randomUUID();
  const key = newAccountKey();
  const created = await directory(env).createAccount(userId, handle.slice(0, 60), keyId, await hash(key), cap);
  return created ? { ...created, key } : null;
}

export function listSubAccounts(env: Env): Promise<SubAccountSummary[]> {
  return directory(env).listAccounts();
}

export async function identifyAccountKey(env: Env, key: string) {
  if (!key.startsWith(ACCOUNT_KEY_PREFIX)) return null;
  return directory(env).identifyAccountKey(await hash(key));
}

// ── One-time magic login codes (`agents open`) ──────────────────────────
const MAGIC_TTL_MS = 60_000;

export function newMagicCode(): string {
  return MAGIC_CODE_PREFIX + secureRandomString(43, 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
}

export async function createMagicLogin(env: Env, userId: string): Promise<{ code: string; expiresIn: number }> {
  const code = newMagicCode();
  await directory(env).createMagicLogin(await hash(code), userId, MAGIC_TTL_MS);
  return { code, expiresIn: Math.floor(MAGIC_TTL_MS / 1000) };
}

export async function redeemMagicLogin(env: Env, code: string): Promise<string | null> {
  if (!code.startsWith(MAGIC_CODE_PREFIX)) return null;
  return directory(env).redeemMagicLogin(await hash(code));
}

// ── Devices ─────────────────────────────────────────────────────────────
export function listDevices(env: Env, userId: string): Promise<DeviceRow[]> {
  return directory(env).devices(userId);
}

export function revokeDevice(env: Env, userId: string, deviceId: string): Promise<boolean> {
  return directory(env).revoke(userId, deviceId);
}

/** Resolve a presented device token. Null covers unknown, malformed and revoked alike. */
export async function identifyDevice(env: Env, token: string) {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  return directory(env).identify(await hash(token));
}

// ── Pairing ─────────────────────────────────────────────────────────────
export interface PairingStart {
  deviceCode: string;
  userCode: string;
  expiresIn: number;
  interval: number;
}

export async function startPairing(env: Env, deviceName: string, originIp: string | null): Promise<PairingStart> {
  const deviceCode = newDeviceCode();
  const userCode = newUserCode();
  await directory(env).startPairing(await hash(deviceCode), userCode, deviceName.slice(0, 60), originIp);
  return { deviceCode, userCode, expiresIn: 600, interval: 5 };
}

export function viewPairing(env: Env, userCode: string): Promise<PairingView | null> {
  return directory(env).pairingByUserCode(userCode.trim().toUpperCase());
}

export function decidePairing(env: Env, userCode: string, userId: string, approve: boolean): Promise<boolean> {
  return directory(env).decidePairing(userCode.trim().toUpperCase(), userId, approve);
}

/**
 * Exchange an approved device code for a token.
 *
 * The plaintext token exists for exactly this one response and is never stored — losing it
 * means pairing again, which is the correct and only recovery.
 */
export async function claimPairing(env: Env, deviceCode: string): Promise<ClaimResult> {
  const token = newDeviceToken();
  return directory(env).claim(await hash(deviceCode), await hash(token), token);
}
