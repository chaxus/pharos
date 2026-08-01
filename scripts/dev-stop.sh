#!/usr/bin/env bash
# 一键停掉所有 tether **开发**进程与快速隧道（清理机制）。
# 不会动生产/live 的 named tunnel（cloudflared tunnel run …）与 launchd 服务。
set +e

# 快速隧道（trycloudflare）：只匹配 `--url`，不碰 named tunnel
pkill -9 -f "cloudflared tunnel --url"
# 中转（Rust）
pkill -9 -f "tether-relay"
# agent（tsx 跑的 src/index.ts，按 tether 的 tsx 路径匹配）
pkill -9 -f "Desktop/tether/node_modules/.pnpm/tsx"
# vite dev（按 tether 的 vite 路径匹配，避免误杀别的项目）
pkill -9 -f "tether/node_modules/.pnpm/vite@"
# 开发用的测试 ttyd（生产用 7681，这里只清 7682）
pkill -9 -f "ttyd -p 7682"

# 释放端口
for p in 8787 5173 7682; do
  pids=$(lsof -tiTCP:$p 2>/dev/null)
  [ -n "$pids" ] && kill -9 $pids 2>/dev/null
done

# 清开发用 .env 与开发用 SQLite（一次性、可重建）
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
rm -f "$ROOT/apps/agent/.env" "$ROOT/apps/relay-rs/.tether-dev.db"

echo "tether 开发栈已全部停止（生产/live 未受影响）。"
