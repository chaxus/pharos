import { defineConfig } from 'vite';

// 网页源码在 web/,构建产物进 public/(被 wrangler assets 托管,已 gitignore)。
// PWA 静态件(manifest/sw/图标)在 web/static/,原样拷进产物根。
export default defineConfig({
  root: 'web',
  publicDir: 'static',
  build: {
    outDir: '../public',
    emptyOutDir: true,
  },
});
