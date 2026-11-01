/**
 * eda-core：KiCad 檔案格式（S-expression）讀寫、資料模型與連通性引擎。純 TypeScript，無 DOM 依賴。
 * 使用方式與設計見 README.md。
 */
export * from './sexpr';
export * from './formats';
export * from './model';
export * from './extract';
export * from './connectivity';
export * from './geom';
export * from './units';
export { newUuid, isUuid } from './uuid';
export { openDocument, documentFromRoot } from './open';
export type { AnyDocument } from './open';
export { edaTasks } from './worker-tasks';
export type { BoardSummary, ParseResult, SchConnectivityResult, TextInput } from './worker-tasks';
