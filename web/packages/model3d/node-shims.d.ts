// 測試用的 Node API 宣告（與 ../node-shims.d.ts 合併；專案沒有安裝 @types/node）。
declare module 'node:fs' {
  export function readFileSync(path: URL | string): Uint8Array;
  export function writeFileSync(path: URL | string, data: string | Uint8Array): void;
  export function existsSync(path: URL | string): boolean;
  export function readdirSync(path: URL | string): string[];
}
declare module 'node:os' {
  export function homedir(): string;
}
declare module 'node:module' {
  export function createRequire(url: string | URL): { (id: string): unknown; resolve(id: string): string };
}
declare module 'node:vm' {
  export function createContext(sandbox: object, opts?: { codeGeneration?: { strings?: boolean; wasm?: boolean } }): object;
  export function runInContext(code: string, ctx: object, opts?: { filename?: string }): unknown;
}
