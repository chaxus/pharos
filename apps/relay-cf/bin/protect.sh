#!/bin/sh
# Put a rate limiting rule in front of the sign-in endpoint.
#
# Why this is not just app code: by the time the Worker answers 401 the request has already
# been counted and billed. WAF rate limiting rules run *before* Workers, and requests they
# block are not counted at all — so this is the only layer that actually caps a flood.
#
# It needs a custom domain: rules are scoped to a zone, and *.workers.dev is not your zone.
# (Which is also why wrangler.jsonc tells you to turn workers_dev off once a domain is bound.)
#
# Usage:
#   CLOUDFLARE_API_TOKEN=... bin/protect.sh [hostname]
#
# The token needs exactly one permission — Zone / Rate Limiting Rules / Edit — on the zone
# holding your hostname. Create it at
# https://dash.cloudflare.com/profile/api-tokens (Create Token → Custom token).
#
# The hostname defaults to the custom domain in wrangler.local.jsonc.
set -e
cd "$(dirname "$0")/.."

API=https://api.cloudflare.com/client/v4
: "${CLOUDFLARE_API_TOKEN:?Set CLOUDFLARE_API_TOKEN (needs Zone / Rate Limiting Rules / Edit)}"

# Free plan caps these: one rule, a 10s window, a 10s block, and Block as the only action.
# Paid plans allow longer windows — raise them there if you have one.
PERIOD=10
REQUESTS=20
TIMEOUT=10
PATH_MATCH="/api/login"

auth() { curl -sS -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H 'content-type: application/json' "$@"; }
jq_() { pnpm exec node -e "$1"; }

HOST="$1"
if [ -z "$HOST" ]; then
  [ -f wrangler.local.jsonc ] || { echo "No hostname given and no wrangler.local.jsonc to read one from." >&2; exit 2; }
  HOST=$(sed 's|//.*||' wrangler.local.jsonc | pnpm exec node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const m = s.match(/"pattern"\s*:\s*"([^"]+)"/);
      if (!m) { console.error("No custom domain route found in wrangler.local.jsonc."); process.exit(2); }
      process.stdout.write(m[1]);
    });')
fi
echo "Hostname: $HOST"

# The zone is whichever of your zones this hostname sits under.
ZONE=$(auth "$API/zones?per_page=200" | HOST="$HOST" jq_ '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const r = JSON.parse(s);
    if (!r.success) { console.error(JSON.stringify(r.errors)); process.exit(1); }
    const host = process.env.HOST;
    const zone = r.result.find((z) => host === z.name || host.endsWith("." + z.name));
    if (!zone) { console.error(`No zone in this account covers ${host}.`); process.exit(1); }
    process.stdout.write(zone.id);
  });')
echo "Zone:     $ZONE"

# Refuse to silently replace rules somebody else put there: the API entrypoint is a PUT that
# overwrites the whole phase, and on the free plan there is only room for one rule.
EXISTING=$(auth "$API/zones/$ZONE/rulesets/phases/http_ratelimit/entrypoint" | jq_ '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const r = JSON.parse(s);
    const rules = (r.result && r.result.rules) || [];
    process.stdout.write(rules.map((x) => x.description || x.expression).join(" | "));
  });')
if [ -n "$EXISTING" ] && [ "$2" != "--force" ]; then
  echo "This zone already has rate limiting rules:" >&2
  echo "  $EXISTING" >&2
  echo "Re-run with --force to replace them." >&2
  exit 2
fi

echo "Applying: block an IP for ${TIMEOUT}s after ${REQUESTS} requests to ${PATH_MATCH} in ${PERIOD}s"
auth -X PUT "$API/zones/$ZONE/rulesets/phases/http_ratelimit/entrypoint" --data @- <<JSON | jq_ '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const r = JSON.parse(s);
    if (!r.success) { console.error(JSON.stringify(r.errors, null, 2)); process.exit(1); }
    console.log("Done. Rules now active:", (r.result.rules || []).length);
  });'
{
  "rules": [
    {
      "description": "agents: throttle sign-in attempts",
      "expression": "(http.request.uri.path contains \"$PATH_MATCH\")",
      "action": "block",
      "ratelimit": {
        "characteristics": ["ip.src", "cf.colo.id"],
        "period": $PERIOD,
        "requests_per_period": $REQUESTS,
        "mitigation_timeout": $TIMEOUT
      },
      "enabled": true
    }
  ]
}
JSON
