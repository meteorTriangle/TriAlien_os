// 讓純 node 腳本可以直接 import 本專案的 .ts（無副檔名的相對匯入 → .ts／index.ts）。
// 用法：node --import ./scripts/ts-loader.mjs scripts/xxx.mjs
import { register } from 'node:module';

register(
  'data:text/javascript,' +
    encodeURIComponent(`
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
export async function resolve(specifier, context, next) {
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
    const base = fileURLToPath(new URL(specifier, context.parentURL));
    for (const cand of [base + '.ts', base + '/index.ts']) {
      if (existsSync(cand) && statSync(cand).isFile()) return next(pathToFileURL(cand).href, context);
    }
  }
  return next(specifier, context);
}
`),
  import.meta.url,
);
