import { buildSchConnectivity, connectivityToNetlist, type SchConnectivity } from '@webos/eda-core';
import type { Design } from './design';
import { buildScene, type RenderOptions } from './render';
import { sceneToSvg } from './svg';
import { scenesToPdf } from './pdf';

/** 連通性（eda-core，已與 kicad-cli 比對）；`includeOffBoard` 預設 false，與 kicad-cli 網表一致。 */
export function designConnectivity(design: Design, opts: { includeOffBoard?: boolean } = {}): SchConnectivity {
  return buildSchConnectivity(design.root, { loadSheet: design.loadSheet, projectName: design.projectName, includeOffBoard: opts.includeOffBoard });
}

/** KiCad S-expression 網表（`kicad-cli sch export netlist --format kicadsexpr` 的格式）。 */
export function exportNetlist(design: Design, opts: { includeOffBoard?: boolean; source?: string } = {}): string {
  const c = designConnectivity(design, opts);
  return connectivityToNetlist(c, opts.source ?? design.rootFile).serialize();
}

/** 每張圖紙實例一個 SVG（同一個圖紙檔被重複使用時，依實例各一張，因為參考編號不同）。 */
export function exportSvgPages(design: Design, opts: RenderOptions = {}): { path: string; svg: string }[] {
  return design.sheets.map((s) => ({ path: s.namePath, svg: sceneToSvg(buildScene(s.doc, { ...opts, instancePath: s.instancePath })) }));
}

/** 整個階層合成一份多頁 PDF（每個圖紙實例一頁）。 */
export function exportPdf(design: Design, opts: RenderOptions = {}): Uint8Array {
  return scenesToPdf(
    design.sheets.map((s) => buildScene(s.doc, { ...opts, instancePath: s.instancePath })),
    { title: design.projectName },
  );
}
