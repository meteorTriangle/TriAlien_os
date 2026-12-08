// 測試只用到 Node 的少數 API（專案沒有安裝 @types/node）。
declare module 'node:events' {
  export function getEventListeners(target: EventTarget, type: string): unknown[];
}
declare module 'node:fs' {
  export function readFileSync(path: URL | string, encoding: 'utf8'): string;
  export function existsSync(path: URL | string): boolean;
  export function readdirSync(path: URL | string): string[];
}
