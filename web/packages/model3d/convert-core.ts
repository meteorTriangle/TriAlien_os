// 來源檔 → GLB 的核心流程（與 Worker 無關，可在 Node 測試）。
import { writeGlb } from './glb';
import { mergeByMaterial } from './merge';
import { modelStats, type Model3D, type ModelStats } from './mesh';
import { STEP_CONVERTER_VERSION, convertStepToModel, type OcctLoader, type StepQuality } from './step';
import { parseWrl } from './wrl';

export type SourceKind = 'step' | 'wrl';

/** wrl-3：平面著色的面不再逐面複製頂點、不寫法線。 */
export const WRL_CONVERTER_VERSION = 'wrl-3';

export interface ConvertOptions {
  /** STEP 三角化品質。預設 normal。 */
  quality?: StepQuality;
  /** WRL：一個 VRML 單位等於幾 mm。預設 2.54（KiCad）。 */
  unitScale?: number;
  /** 'material'：同一節點下材質相同的 mesh 合併（減少 draw call，但失去個別 mesh 名稱）。WRL 預設 'material'，STEP 預設 'none'。 */
  merge?: 'none' | 'material';
}

export type ConvertStage = 'queued' | 'loading' | 'parsing' | 'building' | 'encoding' | 'done';
export interface ConvertProgress {
  stage: ConvertStage;
  /** 0–1，整體進度的粗略估計（STEP 讀取是同步呼叫，期間不會更新）。 */
  fraction: number;
}

export interface ConvertTimings {
  /** 載入 occt WASM（STEP 且第一次）。 */
  loadMs: number;
  /** 讀檔／剖析（STEP：OpenCascade 讀取與三角化；WRL：剖析與三角化）。 */
  parseMs: number;
  /** 整理成 Model3D（依色分組等）。 */
  buildMs: number;
  /** 寫出 GLB。 */
  encodeMs: number;
  totalMs: number;
}

export interface ConvertResult {
  glb: Uint8Array;
  kind: SourceKind;
  stats: ModelStats;
  timings: ConvertTimings;
  warnings: string[];
}

export function converterVersion(kind: SourceKind): string {
  return kind === 'step' ? STEP_CONVERTER_VERSION : WRL_CONVERTER_VERSION;
}

export interface CoreHooks {
  stepLoader?: OcctLoader;
  signal?: AbortSignal;
  progress?: (p: ConvertProgress) => void;
  now?: () => number;
}

export async function convertToGlb(bytes: Uint8Array, kind: SourceKind, opts: ConvertOptions, hooks: CoreHooks): Promise<ConvertResult> {
  const now = hooks.now ?? (() => performance.now());
  const t0 = now();
  const report = (stage: ConvertStage, fraction: number) => hooks.progress?.({ stage, fraction });
  const warnings: string[] = [];
  let model: Model3D;
  let loadMs = 0;
  let parseMs = 0;
  let buildMs = 0;

  if (kind === 'step') {
    const loader = hooks.stepLoader;
    if (!loader) throw new Error('STEP conversion needs an occt loader');
    report('loading', 0.02);
    let tLoadEnd = 0;
    let tReadEnd = 0;
    const timed: OcctLoader = async () => {
      const m = await loader();
      tLoadEnd = now();
      report('parsing', 0.1);
      return {
        ReadStepFile: (c, p) => {
          const r = m.ReadStepFile(c, p);
          tReadEnd = now();
          report('building', 0.6);
          return r;
        },
      };
    };
    model = await convertStepToModel(bytes, timed, { quality: opts.quality }, hooks.signal, warnings);
    const tBuildEnd = now();
    loadMs = tLoadEnd - t0;
    parseMs = tReadEnd - tLoadEnd;
    buildMs = tBuildEnd - tReadEnd;
  } else if (kind === 'wrl') {
    report('parsing', 0.1);
    const r = parseWrl(bytes, { unitScale: opts.unitScale });
    warnings.push(...r.warnings);
    model = r.model;
    parseMs = now() - t0;
  } else throw new Error(`unsupported kind: ${String(kind)}`);

  hooks.signal?.throwIfAborted();
  if ((opts.merge ?? (kind === 'wrl' ? 'material' : 'none')) === 'material') model = mergeByMaterial(model);
  if (model.meshes.length === 0) throw new Error('the file contains no mesh geometry');
  report('encoding', 0.8);
  const tEnc = now();
  const glb = writeGlb(model, { extras: { source: kind, converter: converterVersion(kind) } });
  const encodeMs = now() - tEnc;
  report('done', 1);
  return { glb, kind, stats: modelStats(model), timings: { loadMs, parseMs, buildMs, encodeMs, totalMs: now() - t0 }, warnings };
}
