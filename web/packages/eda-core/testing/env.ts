// 測試輔助：專案沒有 @types/node，所以用 process.getBuiltinModule 取得 Node 內建模組並自行宣告需要的型別。
export interface Dirent {
  name: string;
  isDirectory(): boolean;
  isFile(): boolean;
}
export interface FsLike {
  readFileSync(path: string, enc: 'utf8'): string;
  readFileSync(path: string): Uint8Array;
  writeFileSync(path: string, data: string | Uint8Array): void;
  readdirSync(path: string, opts: { withFileTypes: true }): Dirent[];
  statSync(path: string): { size: number; isDirectory(): boolean };
  existsSync(path: string): boolean;
  mkdirSync(path: string, opts?: { recursive?: boolean }): void;
  rmSync(path: string, opts?: { recursive?: boolean; force?: boolean }): void;
  cpSync(from: string, to: string, opts?: { recursive?: boolean }): void;
  copyFileSync(from: string, to: string): void;
}
export interface PathLike {
  join(...p: string[]): string;
  dirname(p: string): string;
  basename(p: string, ext?: string): string;
  resolve(...p: string[]): string;
}
export interface ProcLike {
  env: Record<string, string | undefined>;
  cwd(): string;
  getBuiltinModule(name: string): unknown;
}

const proc = (globalThis as unknown as { process?: ProcLike }).process;

export const env = (name: string): string | undefined => proc?.env[name];
export const fs = proc?.getBuiltinModule('node:fs') as FsLike;
export const path = proc?.getBuiltinModule('node:path') as PathLike;
export const childProcess = proc?.getBuiltinModule('node:child_process') as {
  execFileSync(cmd: string, args: string[], opts: { cwd?: string; stdio?: string; timeout?: number; maxBuffer?: number; encoding?: 'utf8' }): string;
};
export const workerThreads = proc?.getBuiltinModule('node:worker_threads') as {
  Worker: new (url: URL | string, opts?: { workerData?: unknown; execArgv?: string[] }) => {
    on(ev: string, fn: (v: never) => void): void;
    postMessage(m: unknown, t?: unknown[]): void;
    terminate(): Promise<number>;
  };
};
const os = proc?.getBuiltinModule('node:os') as { homedir(): string };

/** 官方 KiCad 資料庫根目錄（環境變數 KICAD_CORPUS，預設 ~/kicad-corpus）；不存在回傳 undefined。 */
export function corpusRoot(): string | undefined {
  const root = env('KICAD_CORPUS') ?? path.join(os.homedir(), 'kicad-corpus');
  return fs.existsSync(root) ? root : undefined;
}

/** 完整語料測試（`KICAD_CORPUS_FULL=1`）。 */
export const CORPUS_FULL = env('KICAD_CORPUS_FULL') === '1';

/** 測試暫存目錄（在 web/node_modules/.cache 下，不用 /tmp）。 */
export function workDir(name: string): string {
  const dir = path.join(path.resolve(proc!.cwd()), 'node_modules', '.cache', 'eda-core-test', name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** 遞迴列出符合條件的檔案（排序後回傳，結果固定）。 */
export function walk(dir: string, match: (name: string) => boolean): string[] {
  const out: string[] = [];
  const rec = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) rec(p);
      else if (match(e.name)) out.push(p);
    }
  };
  rec(dir);
  return out.sort();
}

/** 每 n 個取一個（固定、可重現的取樣）。 */
export const sample = <T>(xs: T[], n: number): T[] => (CORPUS_FULL || n <= 1 ? xs : xs.filter((_, i) => i % n === 0));

/** kicad-cli 包裝腳本路徑（環境變數 WEBOS_TEST_KICAD_CLI）；未設定回傳 undefined。 */
export const kicadCli = (): string | undefined => env('WEBOS_TEST_KICAD_CLI');

/** 在 `cwd` 執行 kicad-cli（相對路徑參數），回傳 stdout；失敗丟錯。 */
export function runKicadCli(cwd: string, args: string[]): string {
  return childProcess.execFileSync(kicadCli()!, args, { cwd, stdio: 'pipe', timeout: 1_800_000, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}
