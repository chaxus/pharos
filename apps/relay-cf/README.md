# @agents/relay-cf — CF 中转 (Worker + Durable Object)

一个 Worker 同时干三件事：托管网页 (`public/`)、WS 路由 (`src/hub.ts`,单实例 DO)、
dev server 预览隧道 (`/p/:device/:port/*`,绝对路径资源靠 Referer 兜底)。
协议见 `packages/protocol/src/control.ts`;决策背景见 `notes/implemented/architecture/2026-08-02-pivot-to-cloudflare`。

## 路由

| 路径                          | 是什么                                                                      |
| ----------------------------- | --------------------------------------------------------------------------- |
| `/`                           | 公开介绍页(静态、零 JS)。**已登录会 302 到 `/app`** —— 旧书签/已装 PWA 照常 |
| `/app`                        | 控制台本体,任何部署都 `noindex`                                             |
| `/robots.txt`、`/sitemap.xml` | Worker 生成,见下方「收录」                                                  |
| `/api/login`、`/api/me`       | 登录换 cookie / 探测登录态                                                  |
| `/ws?role=web\|cli`           | 网页与设备的 WS                                                             |
| `/p/:device/:port/*`          | 预览隧道                                                                    |

## 部署 (一次性)

```bash
cd apps/relay-cf
npx wrangler login                  # 浏览器授权你的 Cloudflare 账号
npx wrangler deploy                 # 得到 https://agents.<你的子域>.workers.dev
npx wrangler secret put AGENTS_KEY  # 设访问密钥(网页登录 + 设备 CLI 都用它,建议 openssl rand -hex 16)
```

仓库若配了 Actions secret `CLOUDFLARE_API_TOKEN`，推 `main` 会走
[`.github/workflows/deploy.yml`](../../.github/workflows/deploy.yml) 自动部署提交里的
`wrangler.jsonc`（Worker 名 `agents`）。`wrangler.local.jsonc` / 自定义域名仍用上面本机命令。

## 本地开发

```bash
# 密钥在 .dev.vars(gitignore),默认 dev-key-local
pnpm --filter @agents/relay-cf dev   # http://127.0.0.1:8787
pnpm --filter @agents/relay-cf test  # 先 vite build 再跑(有用例读构建出来的 HTML)
```

## 鉴权模型

默认单一共享密钥 `AGENTS_KEY`(见 2026-08-02-pivot-to-cloudflare §2.3):

- 网页：`POST /api/login` 换 HttpOnly cookie，之后 WS / 预览隧道全靠 cookie
- 设备 CLI：WS 走 **`x-agents-key` 请求头**(不是查询串——URL 会进请求日志)
- 比较用常数时间，防时序侧信道

可选：接共享身份服务走 GitHub 登录，`AUTH_PUBLIC_KEY` 配了才开，两种鉴权可以同时存在。
见 `notes/implemented/feature/2026-08-09-github-login-cli-pairing.md`。

## 收录 (逐部署 opt-in，默认关)

MIT 项目会被 fork,每个 fork 部署出来都是同一份文案,默认可索引只会互相打架。所以:

- **不设 `PUBLIC_SITE_URL`**(默认):`robots.txt` 全禁、`/sitemap.xml` 404、介绍页保留 `noindex`。
- **设了**:`robots.txt` 放开(含 AI 训练爬虫,只禁 `/app` `/api/` `/p/` `/ws`)、出 sitemap、
  Worker 用 HTMLRewriter 把介绍页的 `noindex` 换成指向该地址的 `canonical` + `og:url`。

```jsonc
// wrangler.local.jsonc
"vars": { "PUBLIC_SITE_URL": "https://agents.你的域名" },
```

`/app` 在任何部署下都是 `noindex`。改这块务必同步 `test/site.test.ts` —— 这里所有的故障
(私有站被放开、该收录的站带着 noindex)在浏览器里都完全看不出来。

**实现坑**:`run_worker_first: true` 下 Worker 先看到所有请求,而资源层对 `/app.html`
会 302 到 `/app`。所以 `env.ASSETS.fetch` 一律请求**无扩展名**路径,否则重定向再进 Worker
就是死循环(已踩,见 `src/index.ts` 的 `page()`)。
