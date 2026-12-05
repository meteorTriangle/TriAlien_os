// 殼層與 App（iframe）之間的 postMessage 協定。雙方都只接受同源訊息。

import type { HandlerRole } from '../apps';

export const PROTO = 'webos/1';

export const METHODS = [
  'session.me',
  'app.args',
  'app.open', // 以關聯的 App 開啟檔案 { path }
  'app.launch', // 開啟 App { appId, args? }
  'app.handlers', // { path } → { handlers: HandlerInfo[], default } 檔案的候選開啟方式
  'app.openWith', // { path, key } 以指定的開啟方式（HandlerInfo.key）開啟檔案
  'app.setDefault', // { path, key|null } 設定（或清除）該副檔名的預設開啟方式
  'window.setTitle',
  'window.close',
  'window.focus', // App 內的點擊不會傳到殼層，SDK 自動送出
  'window.fullscreen', // { on: boolean } → WindowState：EDA 全螢幕＋Keyboard Lock（需要使用者剛操作過；只限宣告 keyboardLock 的 App）
  'notify',
  'events.subscribe', // { topics: ('fs'|'job'|'sys')[] }
  'fs.list',
  'fs.stat',
  'fs.search',
  'fs.mkdir',
  'fs.move',
  'fs.copy',
  'fs.delete',
  'fs.read', // { path } → { data: ArrayBuffer, type }
  'fs.write', // { path, data: ArrayBuffer|string, overwrite? }
  'fs.upload', // { path, data: Blob|File, overwrite? }；進行中送出 Progress 訊息
  'fs.volumes', // → { name, writable, trash? }[]
  'fs.downloadUrl', // { path, inline? } → string（供 <a download>、<img>/<video> 等使用）
  'jobs.submit', // { type, params } → Job（背景任務；進度由 'job' 事件推送）
  'jobs.cancel', // { id } → Job
  'cancel', // { id }：取消自己進行中的請求（目前只有 fs.upload 支援）
] as const;

/** 檔案的一種開啟方式（App 或服務動作）。 */
export interface HandlerInfo {
  /** 識別字串，用於 app.openWith／app.setDefault。 */
  key: string;
  appId: string;
  title: string;
  role: HandlerRole;
}

export interface HandlersResult {
  /** 候選開啟方式，已依優先序排序。 */
  handlers: HandlerInfo[];
  /** 目前生效的預設（使用者選的，否則優先序最高者）；沒有候選時為 null。 */
  default: string | null;
  /** 使用者是否明確設定過預設。 */
  custom: boolean;
}

/** 視窗狀態（'window' 事件與 window.fullscreen 的結果）。 */
export interface WindowState {
  /** 視窗是否在 EDA 全螢幕中。 */
  fullscreen: boolean;
  /** 是否已鎖定鍵盤（navigator.keyboard.lock()，Chromium）：瀏覽器保留鍵（Ctrl+W、Ctrl+N…）會送到 App。 */
  keyboardLocked: boolean;
}

export type Method = (typeof METHODS)[number];
export const TOPICS = ['fs', 'job', 'sys', 'git.sync', 'window'] as const;
export type Topic = (typeof TOPICS)[number];

export interface Request {
  proto: typeof PROTO;
  id: number;
  method: Method;
  params: Record<string, unknown>;
}

export interface Response {
  proto: typeof PROTO;
  id: number;
  result?: unknown;
  error?: string;
}

export interface EventMessage {
  proto: typeof PROTO;
  event: Topic;
  data: unknown;
}

/** 進行中請求的進度（不是最終回應）。 */
export interface ProgressMessage {
  proto: typeof PROTO;
  id: number;
  progress: { loaded: number; total: number };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isRequest(v: unknown): v is Request {
  return (
    isObj(v) &&
    v.proto === PROTO &&
    Number.isSafeInteger(v.id) &&
    (v.id as number) >= 0 &&
    typeof v.method === 'string' &&
    (METHODS as readonly string[]).includes(v.method) &&
    isObj(v.params)
  );
}

export function isResponse(v: unknown): v is Response {
  return isObj(v) && v.proto === PROTO && Number.isSafeInteger(v.id) && !('method' in v) && !('event' in v) && !('progress' in v);
}

export function isProgress(v: unknown): v is ProgressMessage {
  return isObj(v) && v.proto === PROTO && Number.isSafeInteger(v.id) && isObj(v.progress) && typeof v.progress.loaded === 'number' && typeof v.progress.total === 'number';
}

export function isEvent(v: unknown): v is EventMessage {
  return isObj(v) && v.proto === PROTO && typeof v.event === 'string' && (TOPICS as readonly string[]).includes(v.event);
}

/** 取出必要的字串參數；不是字串或為空時丟出錯誤。 */
export function str(params: Record<string, unknown>, key: string, max = 4096): string {
  const v = params[key];
  if (typeof v !== 'string' || v === '' || v.length > max) throw new Error(`invalid parameter: ${key}`);
  return v;
}
