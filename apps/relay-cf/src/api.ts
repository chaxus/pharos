/**
 * Device pairing and device management — the JSON API behind `agents login` and the
 * approval screen.
 *
 * Shaped after the OAuth device authorization grant (RFC 8628), for the reason that grant
 * exists: the thing being authorised has no browser and no one at its keyboard. A device
 * prints a short code, a human approves it somewhere they are already signed in, and the
 * device exchanges a long code it has held privately the whole time for a token of its own.
 *
 * Two of these routes are **unauthenticated** — they must be, because the device has no
 * credential yet — which makes them the surface worth being careful about:
 *
 *   - A short code is guessable in a way a token is not, so `/api/pairing` (the lookup a
 *     browser does before showing "approve?") is rate limited per IP. Entropy alone is not
 *     the answer when the code is only eight characters.
 *   - Polling is *expected* to fail while a human decides, so a pending answer must not
 *     count against that limit. Only codes that were never valid do.
 *   - `/api/device/code` has no "wrong guess" to count — every call succeeds — so it is
 *     limited on raw volume instead, under its own shard: an unauthenticated caller could
 *     otherwise flood the directory with pairing rows for free, which is a cheaper attack
 *     than guessing a code and doesn't even need one to exist yet.
 *
 * The phishing direction worth naming: someone sends you a code and asks you to approve it,
 * and their machine joins your account. The approval screen therefore shows the device name
 * and where the request came from, and the CLI prints which account it ended up in — either
 * end can catch it, and neither is free to skip.
 */
import type { Env } from './env.ts';
import {
  startPairing,
  viewPairing,
  decidePairing,
  claimPairing,
  listDevices,
  revokeDevice,
  deleteUser,
  createSubAccount,
  listSubAccounts,
} from './accounts.ts';

/** Shard prefix, kept apart from login so a device poll cannot lock out sign-in. */
const PAIR_SHARD = 'pair:';
/** Separate from PAIR_SHARD: this counts *creating* codes, not guessing them. */
const CODE_SHARD = 'code:';

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

function clientIp(request: Request): string | null {
  return request.headers.get('cf-connecting-ip')?.trim() || null;
}

/** Count one bad guess. Returns true when the caller should be turned away. */
async function noteBadGuess(env: Env, request: Request): Promise<boolean> {
  const ip = clientIp(request) ?? 'unknown';
  const outcome = await env.LIMITER.getByName(`${PAIR_SHARD}${ip}`).note();
  return outcome !== 'ok';
}

/** Count one pairing-code creation. Returns true when the caller should be turned away. */
async function noteCodeRequest(env: Env, request: Request): Promise<boolean> {
  const ip = clientIp(request) ?? 'unknown';
  const outcome = await env.LIMITER.getByName(`${CODE_SHARD}${ip}`).note();
  return outcome !== 'ok';
}

/**
 * `POST /api/device/code` — a device asks to be paired. No credential required.
 *
 * The device keeps `deviceCode` to itself and shows the human only `userCode`; that split is
 * the whole point of the grant, since the short code travels through eyes and fingers.
 */
export async function deviceCode(request: Request, env: Env, origin: string): Promise<Response> {
  if (await noteCodeRequest(env, request)) return json({ error: 'too many attempts' }, 429);
  const body = (await request.json().catch(() => null)) as { name?: string } | null;
  const name = (body?.name ?? '').trim() || 'unnamed device';
  const started = await startPairing(env, name, clientIp(request));
  // Built here, not in accounts.ts: the origin is a property of this request (custom domain,
  // workers.dev, local dev), not of the pairing record, so it doesn't belong in storage or in
  // startPairing()'s signature — every caller that isn't an HTTP request (tests included)
  // would otherwise have to invent one.
  const verifyUrl = `${origin}/link?code=${encodeURIComponent(started.userCode)}`;
  return json({ ...started, verifyUrl });
}

/**
 * `POST /api/device/token` — the device redeems its code once a human has approved.
 *
 * Answers with a *status* rather than an error while it waits, so the CLI can poll without
 * treating the normal case as a failure — and so a patient poll never trips the rate limit.
 */
export async function deviceToken(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { deviceCode?: string } | null;
  if (!body?.deviceCode) return json({ error: 'deviceCode is required' }, 400);

  const result = await claimPairing(env, body.deviceCode);
  if (result.ok) {
    return json({ status: 'ok', token: result.token, deviceId: result.deviceId, userId: result.userId });
  }
  // Waiting is not a failure: this is what the CLI sees on every poll until someone decides.
  if (result.reason === 'pending') return json({ status: 'pending' }, 202);
  // Everything else means this code was never going to work, so it counts as a guess.
  if (await noteBadGuess(env, request)) return json({ error: 'too many attempts' }, 429);
  return json({ status: result.reason }, 400);
}

/**
 * `GET /api/pairing?code=XXXX-YYYY` — what the approval screen shows. Requires a session.
 *
 * Rate limited even though it is authenticated: the code, not the session, is the guessable
 * part, and an approved code attaches someone else's machine to this account.
 */
export async function pairingLookup(request: Request, env: Env, url: URL): Promise<Response> {
  const code = url.searchParams.get('code') ?? '';
  const view = await viewPairing(env, code);
  if (!view) {
    if (await noteBadGuess(env, request)) return json({ error: 'too many attempts' }, 429);
    return json({ error: 'no such pairing code (it may have expired)' }, 404);
  }
  return json(view);
}

/** `POST /api/pairing/decide` — approve or deny a pending code. Requires a session. */
export async function pairingDecide(request: Request, env: Env, userId: string): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { code?: string; approve?: boolean } | null;
  if (!body?.code) return json({ error: 'code is required' }, 400);
  const ok = await decidePairing(env, body.code, userId, body.approve !== false);
  if (!ok) {
    if (await noteBadGuess(env, request)) return json({ error: 'too many attempts' }, 429);
    return json({ error: 'that code is no longer pending' }, 409);
  }
  return json({ status: 'ok' });
}

/**
 * `DELETE /api/account` — the account deletes itself. No confirmation step here by design:
 * this is a JSON API behind a button the web console puts a confirmation in front of, and a
 * second confirmation at this layer would just be a second place for the copy to drift out
 * of sync with the first.
 *
 * Two RPCs, not one: the Directory row (account + devices, `accounts.ts`) and the Hub's own
 * storage (sessions and events, `u:<userId>`) are different Durable Objects with nothing
 * transactional between them. Directory goes first — once it's gone, no new device can pair
 * to this account or reach its Hub even if the wipe below fails partway, which is the safer
 * order to fail in.
 */
export async function deleteAccount(env: Env, userId: string): Promise<Response> {
  await deleteUser(env, userId);
  await env.HUB.getByName(`u:${userId}`).wipe();
  return json({ status: 'ok' });
}

/** `GET /api/devices` — this account's devices. Never includes anything token-shaped. */
export async function devicesList(env: Env, userId: string): Promise<Response> {
  const devices = await listDevices(env, userId);
  return json({
    devices: devices.map((d) => ({ id: d.id, name: d.name, createdAt: d.createdAt, lastSeen: d.lastSeen })),
  });
}

/**
 * `DELETE /api/devices/:id` — revoke a device.
 *
 * Scoped by userId in the query itself, not checked afterwards: "revoke it if it is yours"
 * is one statement that cannot be got wrong, where "find it, compare owners, then revoke"
 * is three and has a hole between each pair.
 */
export async function deviceRevoke(env: Env, userId: string, deviceId: string): Promise<Response> {
  const ok = await revokeDevice(env, userId, deviceId);
  return ok ? json({ status: 'ok' }) : json({ error: 'no such device' }, 404);
}

/** `GET /api/accounts` — Owner-only list of built-in sub-accounts (never returns keys). */
export async function accountsList(env: Env): Promise<Response> {
  const accounts = await listSubAccounts(env);
  return new Response(JSON.stringify({ accounts }), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** `POST /api/accounts` — Owner-only sub-account creation; returns plaintext `phk_...` key once. */
export async function accountCreate(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as { handle?: string } | null;
  const handle = (body?.handle ?? '').trim();
  if (!handle) return json({ error: 'handle is required' }, 400);
  const created = await createSubAccount(env, handle);
  if (!created) return json({ error: 'this deployment is not accepting new accounts' }, 403);
  return new Response(JSON.stringify(created), {
    status: 201,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** `DELETE /api/accounts/:userId` — Owner-only revocation + wipe of a built-in sub-account. */
export async function accountDelete(env: Env, userId: string): Promise<Response> {
  if (!userId.startsWith('acct:')) return json({ error: 'invalid sub-account id' }, 400);
  await deleteUser(env, userId);
  await env.HUB.getByName(`u:${userId}`).wipe();
  return json({ status: 'ok' });
}
