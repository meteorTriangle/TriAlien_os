// 把 pdf.js 執行時需要的資料檔（字型、CMap、ICC、WASM）複製到 public/vendor/pdfjs/，由 Gateway 以同源提供。
// 在 dev／build 之前自動執行（package.json 的 predev／prebuild）；輸出已列入 .gitignore。
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const src = new URL('node_modules/pdfjs-dist/', root);
const dst = new URL('public/vendor/pdfjs/', root);

if (!existsSync(fileURLToPath(src))) {
  console.error('pdfjs-dist is not installed; run `npm ci` first');
  process.exit(1);
}
await rm(dst, { recursive: true, force: true });
await mkdir(dst, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
  await cp(new URL(`${dir}/`, src), new URL(`${dir}/`, dst), { recursive: true });
}
await cp(new URL('LICENSE', src), new URL('LICENSE', dst));
console.log('pdf.js assets copied to public/vendor/pdfjs/');
