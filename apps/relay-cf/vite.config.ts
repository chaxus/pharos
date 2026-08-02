import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Web sources live in web/, the build lands in public/ (served by wrangler
// assets, gitignored). PWA static files (manifest/sw/icons) sit in web/static/
// and are copied to the output root verbatim.
//
// Two entries on purpose:
//   index.html  → the public landing page at `/`, zero JavaScript, indexable
//   app.html    → the console at `/app`, behind the key, always noindex
export default defineConfig({
  root: 'web',
  publicDir: 'static',
  build: {
    outDir: '../public',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'web/index.html'),
        app: resolve(__dirname, 'web/app.html'),
      },
    },
  },
});
