#!/bin/sh
# 先构建落地页(vite → public/)，若本机已安装 nsh 则同步打包六端 Web 客户端到 public/app/，再部署;
# 优先用 wrangler.local.jsonc（个人账号配置，gitignore），否则用仓库默认配置
set -e
cd "$(dirname "$0")/.."
pnpm exec vite build
if command -v nsh >/dev/null 2>&1; then
  (cd ../.. && pnpm nsh:package:web)
  node scripts/stage-nsh-web.mjs
fi
# `pnpm exec`, not a bare `wrangler`: this script is also run directly (bin/deploy.sh),
# and only `pnpm run` puts node_modules/.bin on PATH.
if [ -f wrangler.local.jsonc ]; then
  exec pnpm exec wrangler deploy -c wrangler.local.jsonc "$@"
else
  exec pnpm exec wrangler deploy "$@"
fi
