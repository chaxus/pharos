# @tether/relay-cf — CF 中转 (Worker + Durable Object)

一个 Worker 同时干三件事：托管网页 (`public/`)、WS 路由 (`src/hub.ts`,单实例 DO)、
dev server 预览隧道 (`/p/:device/:port/*`,绝对路径资源靠 Referer 兜底)。
协议见 `packages/protocol/src/control.ts`;决策背景见 `changelog/2026-08-02-pivot-to-cloudflare`。

## 部署 (一次性)

```bash
cd apps/relay-cf
npx wrangler login                  # 浏览器授权你的 Cloudflare 账号
npx wrangler deploy                 # 得到 https://tether.<你的子域>.workers.dev
npx wrangler secret put TETHER_KEY  # 设访问密钥(网页登录 + 设备 CLI 都用它,建议 openssl rand -hex 16)
```

## 本地开发

```bash
# 密钥在 .dev.vars(gitignore),默认 dev-key-local
pnpm --filter @tether/relay-cf dev   # http://127.0.0.1:8787
```

## 鉴权模型

单一共享密钥 `TETHER_KEY`(自用产品，故意不上 OIDC，见 2026-08-02-pivot-to-cloudflare §2.3):

- 网页：`POST /api/login` 换 HttpOnly cookie，之后 WS / 预览隧道全靠 cookie
- 设备 CLI:WS 查询串 `?key=`(设备侧没有浏览器 cookie 环境)
- 比较用常数时间，防时序侧信道
