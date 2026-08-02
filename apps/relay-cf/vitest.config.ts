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
        // 测试用固定密钥;线上是 wrangler secret
        bindings: { AGENTS_KEY: 'test-key-0123456789' },
      },
    }),
  ],
});
