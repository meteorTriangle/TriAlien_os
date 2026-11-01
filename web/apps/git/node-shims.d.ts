// git 應用程式的測試／mock 只用到 Node 的少數 API（專案沒有安裝 @types/node）。
declare module 'node:child_process' {
  export interface SpawnResult {
    status: number | null;
    stdout: string;
    stderr: string;
  }
  export function spawnSync(cmd: string, args: string[], opts?: { cwd?: string; input?: string; encoding?: 'utf8'; env?: Record<string, string | undefined> }): SpawnResult;
}
declare module 'node:fs' {
  export function mkdtempSync(prefix: string): string;
  export function writeFileSync(path: string, data: string): void;
  export function mkdirSync(path: string, opts?: { recursive?: boolean }): void;
  export function rmSync(path: string, opts?: { recursive?: boolean; force?: boolean }): void;
}
declare module 'node:http' {
  export const createServer: (handler: (req: any, res: any) => void) => any;
}
declare module 'node:crypto' {
  export function randomBytes(n: number): { toString(enc: string): string };
  export function createHash(alg: string): { update(s: string): { digest(enc: string): string } };
}
declare const process: { cwd(): string; env: Record<string, string | undefined>; argv: string[]; exit(code?: number): never; on(ev: string, fn: () => void): void };
declare const Buffer: any;
declare module 'node:fs' {
  export function readdirSync(path: string): string[];
  export function statSync(path: string): { isDirectory(): boolean };
}
