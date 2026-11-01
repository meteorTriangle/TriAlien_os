// Node 24 直接執行 .ts 時，補上無副檔名的 import 解析與 @webos/* 別名（僅供 tools/ 腳本使用）。
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function resolve(specifier, context, next) {
  if ((specifier.startsWith('.') || specifier.startsWith('/')) && context.parentURL) {
    const base = new URL(specifier, context.parentURL);
    const p = fileURLToPath(base);
    for (const cand of [p + '.ts', p + '/index.ts']) {
      if (existsSync(cand) && statSync(cand).isFile()) return next(pathToFileURL(cand).href, context);
    }
  }
  if (specifier.startsWith('@webos/')) {
    const p = fileURLToPath(new URL('../../' + specifier.slice(7), import.meta.url));
    for (const cand of [p + '.ts', p + '/index.ts']) {
      if (existsSync(cand)) return next(pathToFileURL(cand).href, context);
    }
  }
  return next(specifier, context);
}
