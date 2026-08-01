import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base: '/',
  // allowedHosts: 让隧道的随机/自定义域名能访问 dev 服务器
  // proxy: 开发期把中转的端点转到本地 8787，省掉跨域/登录（中转侧用 TETHER_DEV_USER 放行）。
  // 生产是跨域的：网页静态托管，中转在云端，靠 VITE_RELAY_URL + OIDC token。
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
      '/me': { target: 'http://127.0.0.1:8787' },
      '/devices': { target: 'http://127.0.0.1:8787' },
      '/admin': { target: 'http://127.0.0.1:8787' },
    },
  },
  resolve: {
    alias: { '@': root.replace(/\/$/, '') },
  },
  build: { target: 'esnext' },
});
