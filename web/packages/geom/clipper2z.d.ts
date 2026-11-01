// clipper2-wasm 只替套件主入口提供型別；這裡補上 ES 版入口。
declare module 'clipper2-wasm/dist/es/clipper2z.js' {
  import type { MainModule } from 'clipper2-wasm/dist/clipper2z.js';
  const factory: (opts?: { locateFile?: (path: string, prefix: string) => string }) => Promise<MainModule>;
  export default factory;
}
