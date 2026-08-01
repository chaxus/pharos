#!/usr/bin/env bash
# tether 开发期一键起栈：dev ttyd(-a,7682) + Rust 中转 + agent + vite。
#
# 开发期走 vite 代理（浏览器只连 dev 服务器，vite 把 /ws /me /devices 转到 127.0.0.1:8787），
# 身份用 TETHER_DEV_USER 覆盖 → **不需要跑 IdP 就能开发**。
# 生产是跨域 + OIDC 登录，见 apps/web/.env.example 与 apps/relay-rs/README.md。
#
# 停止：bash scripts/dev-stop.sh
set -euo pipefail
cd "$(cd "$(dirname "$0")/.." && pwd)"

DEV_USER="dev@tether.local"
DEV_DB="apps/relay-rs/.tether-dev.db"
ADMIN_TOKEN="$(openssl rand -hex 16)"

echo "清理旧进程…"; bash scripts/dev-stop.sh >/dev/null 2>&1 || true; sleep 1
rm -f "$DEV_DB"

echo "起 dev ttyd (-a launcher, 127.0.0.1:7682)…"
ttyd -p 7682 -i lo0 -W -a -c dev:devpass "$(pwd)/scripts/tether-tmux.sh" >/tmp/tether-dev-ttyd.log 2>&1 &

echo "起中转 (127.0.0.1:8787)…"
TETHER_DB="$DEV_DB" ADMIN_TOKEN="$ADMIN_TOKEN" \
  ADMIN_SUBS="$DEV_USER" TETHER_DEV_USER="$DEV_USER" BIND=127.0.0.1 PORT=8787 \
  apps/relay-rs/target/release/tether-relay >/tmp/tether-dev-relay.log 2>&1 &
# 等中转起来（TETHER_DEV_USER 会自动建档）
for _ in $(seq 1 20); do curl -sf localhost:8787/health >/dev/null 2>&1 && break; sleep 0.3; done

echo "建设备并取一次性令牌（走设备自助端点，dev 身份免登录）…"
RESP=$(curl -s -X POST localhost:8787/devices \
  -H 'Content-Type: application/json' -d '{"name":"这台 Mac"}')
DEVICE_TOKEN=$(printf '%s' "$RESP" | grep -o '"token":"[^"]*"' | head -1 | cut -d'"' -f4)
[ -n "$DEVICE_TOKEN" ] || { echo "取设备令牌失败：$RESP"; exit 1; }

echo "起 agent…"
printf 'RELAY_URL=ws://127.0.0.1:8787\nDEVICE_TOKEN=%s\nDEVICE_ID=%s\nDEVICE_NAME=%s\nTTYD_URL=http://127.0.0.1:7682\nTTYD_CRED=dev:devpass\n' \
  "$DEVICE_TOKEN" "$(hostname -s)" "这台 Mac" > apps/agent/.env
( cd apps/agent && pnpm start >/tmp/tether-dev-agent.log 2>&1 & )

echo "起 vite dev (5173, 代理 /ws /me /devices → 8787)…"
( pnpm --filter @tether/web dev >/tmp/tether-dev-web.log 2>&1 & )

sleep 4
echo
echo "✅ 开发栈已起。本地开 http://localhost:5173（TETHER_DEV_USER=$DEV_USER 免登录，不需要 IdP）。"
echo "   break-glass admin 令牌：$ADMIN_TOKEN （curl -H \"X-Admin-Token: …\" localhost:8787/admin/users）"
echo "   日志：/tmp/tether-dev-*.log    停止：bash scripts/dev-stop.sh"
