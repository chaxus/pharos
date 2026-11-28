#!/usr/bin/env bash
# agents one-shot bootstrap (macOS / Linux) — Noop-style primary path.
#   curl -fsSL https://raw.githubusercontent.com/chaxus/agents/main/install.sh | bash
#   Or from a checkout:  ./install.sh
#
# Deploys the Cloudflare relay (if wrangler is logged in), writes ~/.config/agents/config.json,
# seeds fleet, links the CLI, and installs a background service (launchd / systemd).
set -euo pipefail

REPO_URL="${AGENTS_REPO:-https://github.com/chaxus/agents.git}"
HOME_CFG="${AGENTS_HOME:-$HOME/.config/agents}"
LOG="${HOME_CFG}/install.log"
mkdir -p "$HOME_CFG"
: >"$LOG"

if [ -t 1 ]; then B=$'\e[1m'; D=$'\e[2m'; G=$'\e[32m'; Y=$'\e[33m'; R=$'\e[31m'; N=$'\e[0m'; else B= D= G= Y= R= N=; fi
step() { printf "  %s%-32s%s" "$D" "$1" "$N"; }
ok()   { printf "%s✓%s %s\n" "$G" "$N" "${1:-}"; }
warn() { printf "%s!%s %s\n" "$Y" "$N" "$1"; }
fail() { printf "%s✗%s %s\n" "$R" "$N" "$1"; exit 1; }
run()  { "$@" >>"$LOG" 2>&1; }

on_fail() {
  printf "%s✗%s\n\n  Something went wrong. Asking the AI medic to fix it (details: %s)\n\n" "$R" "$N" "$LOG"
  if command -v claude >/dev/null; then
    claude -p "agents install.sh failed on $(uname -a). Read $LOG, fix the cause, then finish the installation by rerunning: $0 $*" --permission-mode acceptEdits || true
  else
    printf "  Install Claude Code (claude) for auto-medic, then re-run. Log: %s\n\n" "$LOG"
  fi
}
trap on_fail ERR

ROOT="$(cd "$(dirname "$0")" 2>/dev/null && pwd || true)"
if [ -z "${ROOT}" ] || [ ! -f "$ROOT/package.json" ] || ! grep -q '"name": "agents"' "$ROOT/package.json" 2>/dev/null; then
  ROOT="$HOME_CFG/app"
  step "clone"
  if [ -d "$ROOT/.git" ]; then
    run git -C "$ROOT" pull -q --ff-only || true
  else
    run git clone -q "$REPO_URL" "$ROOT"
  fi
  ok "$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo ok)"
else
  step "checkout"; ok "$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo local)"
fi

printf "\n%sagents%s — phone control plane + fleet brain\n\n" "$B" "$N"

step "node"
command -v node >/dev/null || fail "install Node ≥ 23 first (https://nodejs.org)"
NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
[ "$NODE_MAJOR" -ge 23 ] || fail "Node ≥ 23 required (found $(node -v))"
ok "$(node -v)"

step "pnpm"
if ! command -v pnpm >/dev/null; then
  run bash -c "curl -fsSL https://get.pnpm.io/install.sh | sh -"
  export PNPM_HOME="${PNPM_HOME:-$HOME/Library/pnpm}"
  export PATH="$PNPM_HOME:$HOME/.local/share/pnpm:$PATH"
fi
command -v pnpm >/dev/null || fail "pnpm not on PATH after install"
ok "$(pnpm -v)"

step "deps"
(cd "$ROOT" && run pnpm install --frozen-lockfile) || (cd "$ROOT" && run pnpm install)
ok

HAVE=()
for c in claude codex cursor-agent agent gh; do
  command -v "$c" >/dev/null && HAVE+=("$c")
done
step "AI tools"
if [ ${#HAVE[@]} -gt 0 ]; then ok "${HAVE[*]}"; else warn "install claude and/or cursor-agent, then log in"; fi

KEY_FILE="$HOME_CFG/.install-key"
if [ -f "$HOME_CFG/config.json" ]; then
  EXISTING_URL="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).url||'')}catch{}" "$HOME_CFG/config.json" 2>/dev/null || true)"
  EXISTING_KEY="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).key||'')}catch{}" "$HOME_CFG/config.json" 2>/dev/null || true)"
else
  EXISTING_URL=""; EXISTING_KEY=""
fi

RELAY_URL="${AGENTS_URL:-$EXISTING_URL}"
AGENTS_KEY="${AGENTS_KEY:-$EXISTING_KEY}"
if [ -z "$AGENTS_KEY" ]; then
  if command -v openssl >/dev/null; then AGENTS_KEY="$(openssl rand -hex 16)"; else AGENTS_KEY="$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")"; fi
  echo "$AGENTS_KEY" >"$KEY_FILE"
fi

step "relay"
if command -v wrangler >/dev/null || (cd "$ROOT/apps/relay-cf" && pnpm exec wrangler --version >/dev/null 2>&1); then
  if [ -z "$RELAY_URL" ] || [ "${AGENTS_DEPLOY:-}" = "1" ]; then
    if [ -r /dev/tty ]; then
      (cd "$ROOT/apps/relay-cf" && pnpm exec wrangler whoami </dev/tty >>"$LOG" 2>&1) || \
        (cd "$ROOT/apps/relay-cf" && pnpm exec wrangler login </dev/tty >>"$LOG" 2>&1) || warn "wrangler login skipped — set AGENTS_URL to an existing relay"
    fi
    if (cd "$ROOT/apps/relay-cf" && bash bin/deploy.sh >>"$LOG" 2>&1); then
      # Prefer workers.dev from last deploy log line if present
      RELAY_URL="${AGENTS_URL:-$(grep -Eo 'https://[a-zA-Z0-9.-]+\.workers\.dev' "$LOG" | tail -1 || true)}"
      if [ -n "$RELAY_URL" ]; then
        (cd "$ROOT/apps/relay-cf" && printf '%s' "$AGENTS_KEY" | pnpm exec wrangler secret put AGENTS_KEY >>"$LOG" 2>&1) || warn "set AGENTS_KEY with: wrangler secret put AGENTS_KEY"
        ok "$RELAY_URL"
      else
        warn "deploy finished but URL unknown — set AGENTS_URL and re-run"
      fi
    else
      warn "deploy failed (see $LOG) — reuse AGENTS_URL if you already have a relay"
    fi
  else
    ok "reuse $RELAY_URL"
  fi
else
  warn "wrangler unavailable — set AGENTS_URL to your workers.dev URL"
fi

# VAPID once, like Noop ~/.noop/vapid.json — redeploys keep phone Push subscriptions.
step "vapid"
VAPID_FILE="$HOME_CFG/vapid.json"
VAPID_JSON="$(VAPID_FILE="$VAPID_FILE" VAPID_SUBJECT="${VAPID_SUBJECT:-mailto:agents@localhost}" node <<'EOF'
const fs = require('fs');
const path = process.env.VAPID_FILE;
const subject = process.env.VAPID_SUBJECT || 'mailto:agents@localhost';
async function loadOrCreate() {
  if (fs.existsSync(path)) {
    const k = JSON.parse(fs.readFileSync(path, 'utf8'));
    if (k.publicKey && k.privateKey) return { ...k, subject: k.subject || subject };
  }
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', kp.privateKey);
  const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
  const keys = { publicKey: b64u(raw), privateKey: jwk.d, subject };
  fs.mkdirSync(require('path').dirname(path), { recursive: true });
  fs.writeFileSync(path, JSON.stringify(keys, null, 2) + '\n', { mode: 0o600 });
  return keys;
}
loadOrCreate().then((k) => {
  process.stdout.write(JSON.stringify({ publicKey: k.publicKey, privateKey: k.privateKey, subject: k.subject || subject }));
}).catch((e) => { console.error(e); process.exit(1); });
EOF
)"
HAVE_WRANGLER=0
if command -v wrangler >/dev/null || (cd "$ROOT/apps/relay-cf" && pnpm exec wrangler --version >/dev/null 2>&1); then HAVE_WRANGLER=1; fi
if [ -n "$VAPID_JSON" ] && [ "$HAVE_WRANGLER" = 1 ]; then
  VAPID_PUB="$(node -e "console.log(JSON.parse(process.argv[1]).publicKey)" "$VAPID_JSON")"
  VAPID_PRIV="$(node -e "console.log(JSON.parse(process.argv[1]).privateKey)" "$VAPID_JSON")"
  VAPID_SUB="$(node -e "console.log(JSON.parse(process.argv[1]).subject||'mailto:agents@localhost')" "$VAPID_JSON")"
  if (cd "$ROOT/apps/relay-cf" && printf '%s' "$VAPID_PUB" | pnpm exec wrangler secret put VAPID_PUBLIC_KEY >>"$LOG" 2>&1) \
    && (cd "$ROOT/apps/relay-cf" && printf '%s' "$VAPID_PRIV" | pnpm exec wrangler secret put VAPID_PRIVATE_KEY >>"$LOG" 2>&1) \
    && (cd "$ROOT/apps/relay-cf" && printf '%s' "$VAPID_SUB" | pnpm exec wrangler secret put VAPID_SUBJECT >>"$LOG" 2>&1); then
    ok "$VAPID_FILE"
  else
    warn "VAPID secrets not set — enable Push later with wrangler secret put VAPID_*"
  fi
else
  [ -f "$VAPID_FILE" ] && ok "wrote $VAPID_FILE (set Worker secrets later)" || warn "vapid skipped"
fi

[ -n "$RELAY_URL" ] || fail "No relay URL. Deploy once or: AGENTS_URL=https://….workers.dev AGENTS_KEY=… ./install.sh"

step "config"
NAME="$(hostname -s 2>/dev/null || hostname || echo Mac)"
PROJECTS="${AGENTS_PROJECTS:-$HOME/Desktop}"
node <<EOF
const fs = require('fs');
const path = ${JSON.stringify("$HOME_CFG/config.json")};
const next = {
  url: ${JSON.stringify("$RELAY_URL")},
  key: ${JSON.stringify("$AGENTS_KEY")},
  name: ${JSON.stringify("$NAME")},
  projects: [${JSON.stringify("$PROJECTS")}],
};
let prev = {};
try { prev = JSON.parse(fs.readFileSync(path, 'utf8')); } catch {}
fs.writeFileSync(path, JSON.stringify({ ...prev, ...next, projects: next.projects }, null, 2) + '\n');
EOF
ok "$HOME_CFG/config.json"

step "CLI link"
mkdir -p "$HOME/.local/bin"
CLI_BIN="$ROOT/apps/cli/bin/agents.js"
if [ -f "$CLI_BIN" ]; then
  ln -sfn "$CLI_BIN" "$HOME/.local/bin/agents"
  ok "$HOME/.local/bin/agents"
else
  (cd "$ROOT" && run pnpm --filter @alixex/agents-cli build) || true
  ln -sfn "$CLI_BIN" "$HOME/.local/bin/agents" 2>/dev/null || warn "link agents onto PATH manually"
fi

step "fleet"
if [ -x "$HOME/.local/bin/agents" ] || command -v agents >/dev/null; then
  AGENTS_CMD="$(command -v agents || echo "$HOME/.local/bin/agents")"
  run "$AGENTS_CMD" fleet-init || (cd "$ROOT" && run pnpm --filter @alixex/agents-cli exec tsx src/index.ts fleet-init)
  # Prefer an installed harness for routine/open-task auto-dispatch (no silent default).
  HARNESS=""
  if command -v claude >/dev/null; then HARNESS=claude; fi
  if [ -n "$HARNESS" ] && [ -f "$HOME_CFG/fleet/config.json" ]; then
    node -e "
      const fs=require('fs'); const p=process.argv[1]; const h=process.argv[2];
      const c=JSON.parse(fs.readFileSync(p,'utf8'));
      c.dispatch={...(c.dispatch||{}), harness: c.dispatch?.harness || h};
      fs.writeFileSync(p, JSON.stringify(c,null,2)+'\n');
    " "$HOME_CFG/fleet/config.json" "$HARNESS"
  fi
  ok
else
  warn "fleet-init skipped — run: agents fleet-init"
fi

step "service"
if command -v agents >/dev/null || [ -x "$HOME/.local/bin/agents" ]; then
  AGENTS_CMD="$(command -v agents || echo "$HOME/.local/bin/agents")"
  case "$(uname -s)" in
    Darwin) run "$AGENTS_CMD" install && ok "launchd" || warn "agents install failed — run it after PATH is set" ;;
    Linux)  run "$AGENTS_CMD" install && ok "systemd" || warn "agents install failed — run it after PATH is set" ;;
    *)      warn "no background service on $(uname -s); start with: agents" ;;
  esac
else
  warn "agents not on PATH yet"
fi

case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *)
  printf "\n  %sAdd ~/.local/bin to your PATH to use the agents command.%s\n" "$D" "$N"
esac

printf "\n  Relay:  %s\n" "$RELAY_URL"
printf "  Key:    %s (also AGENTS_KEY on the Worker)\n" "$AGENTS_KEY"
printf "  Phone:  open the relay URL and paste the key once.\n"
printf "  Log:    %s\n\n" "$LOG"
