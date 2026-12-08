/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { clipperNoEval } from './packages/geom/vite-plugin';
import { model3d } from './packages/model3d/vite-plugin';

// 開發時 Gateway 的位址（scripts/dev-run.sh 預設 127.0.0.1:3056）。
const gateway = process.env.WEBOS_GATEWAY ?? 'http://127.0.0.1:3056';

// 內建 App 的頁面（apps/<名稱>/index.html）；新增 App 時加在這裡。
const APP_PAGES = ['about', 'files', 'editor', 'viewer', 'monitor', 'terminal', 'gl-demo', 'kicad', 'kicad-project', 'pdf', 'symbol-editor', 'schematic', 'footprint-editor', 'pcb-editor', 'git', 'services'];

export default defineConfig({
  // clipper2-wasm 的 embind 用 new Function；Gateway 的 CSP 不允許 unsafe-eval，建置時改成閉包版本。
  // model3d()：STEP 轉檔（occt-import-js）同樣去掉 eval、Worker 用 ES 格式、附 LGPL 授權檔（D14M-1～3，14-F 啟用）。
  plugins: [clipperNoEval(), model3d()],
  // Worker 的建置不會沿用上面的外掛（DRC、鋪銅的 Worker 也用 clipper2-wasm）；model3d() 另外加上自己的 Worker 外掛（Vite 會串接）。
  worker: { plugins: () => [clipperNoEval()] },
  resolve: {
    // 共用套件：web/packages/<名稱>/index.ts → @webos/<名稱>
    alias: { '@webos': new URL('./packages', import.meta.url).pathname },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      // 殼層與內建 App 各自是一個頁面；App 以 iframe 載入。
      input: {
        shell: new URL('./index.html', import.meta.url).pathname,
        ...Object.fromEntries(APP_PAGES.map((n) => [n, new URL(`./apps/${n}/index.html`, import.meta.url).pathname])),
      },
    },
  },
  server: {
    proxy: {
      '/api': gateway,
      '/ws': { target: gateway.replace(/^http/, 'ws'), ws: true },
    },
  },
  test: {
    include: ['src/**/*.test.ts', 'apps/**/*.test.ts', 'packages/**/*.test.ts'],
    environment: 'node',
  },
});
