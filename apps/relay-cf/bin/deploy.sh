#!/bin/sh
# 先构建网页(vite → public/),再部署;
# 优先用 wrangler.local.jsonc（个人账号配置，gitignore），否则用仓库默认配置
set -e
cd "$(dirname "$0")/.."
pnpm exec vite build
if [ -f wrangler.local.jsonc ]; then
  exec wrangler deploy -c wrangler.local.jsonc "$@"
else
  exec wrangler deploy "$@"
fi
