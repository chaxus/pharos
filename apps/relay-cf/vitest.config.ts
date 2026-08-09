import { defineConfig } from 'vitest/config';
import { cloudflareTest } from '@cloudflare/vitest-pool-workers';

// 在真实 workerd 里跑:DO、SQLite、WebSocket hibernation 的行为都和线上一致。
// 用 mock 跑这些没有意义——本项目已经被"以为内存计数够用,实际 hibernation 会清空"坑过一次。
//
// 注意:@cloudflare/vitest-pool-workers 0.20 起改成 Vite 插件(cloudflareTest),
// 不再有 `defineWorkersConfig` 和 `/config` 子路径导出。
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          // 测试用固定密钥;线上是 wrangler secret
          AGENTS_KEY: 'test-key-0123456789',
          // **必须显式置空**。测试会加载 .dev.vars,而那里放着真实的 webhook ——
          // 于是每一次成功登录的用例都会往真的群里发一条 "agents sign-in"。
          // 一个跑几十次登录的测试文件 = 几十条通知,内容还是 https://agents.test,
          // 看起来像有人在打你的站。**踩过一次,别删这两行。**
          // (notify.ts 在 URL 为空时直接返回;notify.test.ts 自己传 env,不受影响。)
          LARK_WEBHOOK_URL: '',
          LARK_WEBHOOK_SECRET: '',
          // 测试用的 Ed25519 公钥,配对私钥只存在于 auth.test.ts 里(这个 Worker 从不签名,
          // 只验证)。跟 chaxus/auth 仓库自己测试用的是同一对,纯粹图省事 —— 不对应任何
          // 真实部署,公开写在这里没有风险。设了这个不代表"多租户默认开着":currentUser()
          // 只有在请求真的带了 chaxus_session cookie 时才会走到这条分支,其余测试不受影响。
          AUTH_PUBLIC_KEY: 'jtLD5KTNQegI+SdPFnpXKHLi7e6QlfmqfMHz3mVB/zo=',
        },
      },
    }),
  ],
});
