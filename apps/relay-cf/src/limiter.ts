/**
 * Login rate limiting — one Durable Object per client IP.
 *
 * It used to live on the Hub, which worked only because there was exactly one Hub. Under
 * accounts the Hub is per-tenant, and **login happens before identity exists**: there is no
 * tenant to route a failed attempt to. So it moves out, and shards by IP instead — which is
 * also the right shape, since one attacker no longer locks out everyone else.
 *
 * Sharding by IP does mean an attacker with many addresses gets a fresh budget per address.
 * That is the accepted trade: the alternative — a single global counter — turns any flood
 * into an outage for the legitimate owner, which is worse than the thing it prevents.
 * The per-IP write cap below is what keeps a distributed flood from eating the row budget.
 */
import { DurableObject } from 'cloudflare:workers';

/** Failed logins older than this stop counting toward the limit. */
const WINDOW_MS = 10 * 60_000;
const MAX_FAILS = 10;

/**
 * Outcome of a failed sign-in.
 *
 * `justBlocked` is separated from `blocked` so a notification can fire on the *transition*
 * only. Alerting on every attempt past the threshold would hand an unauthenticated caller an
 * amplifier: one request in, one chat message out, indefinitely.
 */
export type LoginFailure = 'ok' | 'justBlocked' | 'blocked';

export class Limiter extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS fails (ts INTEGER NOT NULL)`);
    });
  }

  /**
   * Record a failed login and report whether the limit is now reached — in **one** round trip.
   *
   * Persisted, not held in memory: a Durable Object sleeps whenever it is idle and in-memory
   * counters reset with it, which made an earlier version wave through a dozen wrong keys.
   *
   * **It stops writing once blocked**, which is the difference between a nuisance and an
   * outage. This is the only unauthenticated path that touches storage, so a flood of wrong
   * keys lands here; row writes are the scarcest daily quota, and an unbounded
   * one-write-per-guess would let a stranger exhaust it and take out the thing the writes are
   * actually for — the session history. Past the threshold every further guess is a read, and
   * the answer is 429 either way.
   */
  async note(): Promise<LoginFailure> {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec(`DELETE FROM fails WHERE ts < ?`, now - WINDOW_MS);
    const fails = sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM fails`).one().n;
    if (fails >= MAX_FAILS) return 'blocked';
    sql.exec(`INSERT INTO fails (ts) VALUES (?)`, now);
    return fails + 1 >= MAX_FAILS ? 'justBlocked' : 'ok';
  }
}
