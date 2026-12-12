// DRC（15-F）：與 KiCad 10.0.8 的 `kicad-cli pcb drc` 相同的檢查、訊息與 JSON。
export { runDrc, type DrcOptions, type DrcContext, type DrcCheck } from './run';
export { DRC_INCLUDE_ALL, drcIncluded, drcToKicadJson, type DrcInclude, type DrcItem, type DrcReport, type DrcViolation, type KicadDrcJson, type KicadDrcViolation } from './types';
export { compareDrc, KICAD_TYPE_CAP, type DrcDiff, type DrcTypeStat } from './compare';
export { DRC_CHECKS, DRC_IMPLEMENTED, drcSeverities, drcTitle, type DrcSeverity } from './settings';
export { DrcBoard } from './model';
export { NULL_UUID, exclusionKey, exclusionMatches, exclusionsJson, readExclusions, withExclusion, type DrcExclusion } from './exclusions';
export { DrcRunner, type DrcRunCall } from './client';
export type { DrcProgress, DrcTaskOutput } from './worker-task';
export { drcReportText, drcRuleLine } from './report-text';
export { druCheck, druCompileError, type DruProblem } from './dru';
export { boardRules, type BoardRules } from './rules';
