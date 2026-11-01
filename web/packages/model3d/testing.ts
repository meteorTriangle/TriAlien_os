// 測試共用：在 Node 載入 occt-import-js（讀本機 node_modules 內的 .wasm）。不屬於執行期 API。
import type { OcctLoader, OcctModule } from './step';

let cached: Promise<OcctModule> | undefined;

export const nodeOcctLoader: OcctLoader = () => {
  cached ??= import('occt-import-js').then((m) => {
    const factory = (m as { default?: typeof m.default }).default ?? (m as unknown as typeof m.default);
    return factory();
  });
  return cached;
};

export const env = (name: string): string | undefined => (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[name];
