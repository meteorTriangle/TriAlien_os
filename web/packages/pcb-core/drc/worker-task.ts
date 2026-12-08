// DRC 在 Web Worker 裡跑（15-F2b）：主執行緒傳扁平編碼的板子、`.kicad_pro`、`.kicad_dru`，
// 需要時先重新填充覆銅（KiCad 對話框的「Refill all zones before performing DRC」），再跑 runDrc。
// 回傳的報告拿掉節點參照（主執行緒依 uuid 對回自己的節點）；填充結果以 zone 的序號回傳，主執行緒寫進文件（可復原）。
import type { TaskContext } from '@webos/worker';
import { decodeTree, type EncodedTree } from '@webos/eda-core';
import { applyZoneFills, fillZones, zoneFillProject, type ZoneLayerFill } from '../zone-fill';
import { runDrc } from './run';
import type { DrcReport, DrcViolation } from './types';

export interface DrcTaskInput {
  tree: EncodedTree;
  project?: unknown;
  dru?: string;
  refill: boolean;
  allTrackErrors?: boolean;
  source?: string;
}

export interface DrcTaskOutput {
  report: DrcReport;
  /** 重新填充的結果（第幾個 zone、各層的填充）；沒有重新填充時是空的。 */
  fills: { index: number; layers: ZoneLayerFill[] }[];
  ms: number;
}

/** 進度：`phase` 是 KiCad 進度訊息的對應（Refilling all zones… / Running tests…），`f` 是 0–1。 */
export interface DrcProgress {
  phase: 'refill' | 'tests';
  f: number;
}

/** 拿掉節點參照（structured clone 不能傳類別，也不必傳）。 */
export function stripReport(r: DrcReport): DrcReport {
  const v = (x: DrcViolation): DrcViolation => ({ ...x, items: x.items.map(({ node: _n, ...i }) => i) });
  return { ...r, violations: r.violations.map(v), unconnected: r.unconnected.map(v) };
}

export async function drcTask(p: DrcTaskInput, ctx?: Pick<TaskContext, 'progress' | 'signal'>): Promise<DrcTaskOutput> {
  const t0 = performance.now();
  const root = decodeTree(p.tree);
  let fills: DrcTaskOutput['fills'] = [];
  if (p.refill) {
    ctx?.progress({ phase: 'refill', f: 0 } satisfies DrcProgress);
    const zf = await fillZones(root, zoneFillProject(p.project));
    ctx?.signal.throwIfAborted();
    applyZoneFills(zf);
    fills = zf.map((f) => ({ index: f.index, layers: f.layers }));
  }
  const report = await runDrc(root, {
    project: p.project,
    dru: p.dru,
    source: p.source,
    allTrackErrors: p.allTrackErrors,
    signal: ctx?.signal,
    progress: (done, total) => ctx?.progress({ phase: 'tests', f: done / total } satisfies DrcProgress),
  });
  return { report: stripReport(report), fills, ms: performance.now() - t0 };
}

export const drcTasks = {
  'pcb.drc': (p: DrcTaskInput, ctx: TaskContext) => drcTask(p, ctx),
};
