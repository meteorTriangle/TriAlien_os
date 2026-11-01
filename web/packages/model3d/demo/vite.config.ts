// 示範頁的獨立 Vite 設定（不影響 web/vite.config.ts）：
//   開發：  cd web && npx vite --config packages/model3d/demo/vite.config.ts
//   建置：  cd web && npx vite build --config packages/model3d/demo/vite.config.ts --outDir <輸出目錄>
import { defineConfig } from 'vite';
import { model3d } from '../vite-plugin';

export default defineConfig({
  root: new URL('.', import.meta.url).pathname,
  plugins: [model3d()],
  resolve: { alias: { '@webos': new URL('../..', import.meta.url).pathname } },
  build: { outDir: new URL('./dist', import.meta.url).pathname, emptyOutDir: true },
});
