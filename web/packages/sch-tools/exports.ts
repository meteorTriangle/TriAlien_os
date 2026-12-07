import type { Design } from './design';
import { buildScene, type RenderOptions } from './render';
import { sceneToSvg } from './svg';
import { scenesToPdf } from './pdf';

export { designConnectivity } from './design-connectivity';
import { designConnectivity } from './design-connectivity';
import { allegro, cadstar, orcadPcb2, pads } from './netlist-formats';
import { kicadSexprNetlist, kicadXmlNetlist } from './netlist-kicad';

export type NetlistFormat = 'kicadsexpr' | 'kicadxml' | 'orcadpcb2' | 'cadstar' | 'pads' | 'allegro' | 'spice';

export interface ExportNetlistOptions {
  includeOffBoard?: boolean;
  /** 檔頭的來源路徑；預設根原理圖檔名。 */
  source?: string;
  format?: NetlistFormat;
  /** 檔頭的時間（`YYYY-MM-DDTHH:MM:SS`），OrcadPCB2、CADSTAR、Allegro 用；省略時用現在。 */
  date?: string;
  /** 專案的 `sym-lib-table`（KiCad 格式網表的 `libraries` 區段）。 */
  symLibTable?: { name: string; uri: string }[];
}

/** 網表（`kicad-cli sch export netlist --format …`）：kicadsexpr 預設，另有 kicadxml、orcadpcb2、cadstar、pads、allegro、簡易 spice。 */
export function exportNetlist(design: Design, opts: ExportNetlistOptions = {}): string {
  const fmt = opts.format ?? 'kicadsexpr';
  if (fmt === 'kicadsexpr') return kicadSexprNetlist(design, { source: opts.source ?? design.rootFile, date: opts.date, symLibTable: opts.symLibTable });
  if (fmt === 'kicadxml') return kicadXmlNetlist(design, { source: opts.source ?? design.rootFile, date: opts.date, symLibTable: opts.symLibTable });
  if (fmt === 'orcadpcb2') return orcadPcb2(design, opts);
  if (fmt === 'cadstar') return cadstar(design, opts);
  if (fmt === 'pads') return pads(design, opts);
  if (fmt === 'allegro') return allegro(design, { source: opts.source ?? design.rootFile, date: opts.date });
  const c = designConnectivity(design, opts);
  // spice
  const lines = [`* ${design.projectName} SPICE netlist`];
  for (const comp of c.components) {
    const compPins = c.nets
      .flatMap((n) => n.pins.filter((p) => p.ref === comp.ref).map((p) => ({ num: p.number, net: n.name })))
      .sort((a, b) => a.num.localeCompare(b.num, undefined, { numeric: true }));
    lines.push(`${comp.ref} ${compPins.map((p) => p.net).join(' ')} ${comp.value}`);
  }
  lines.push('.end');
  return lines.join('\n') + '\n';
}

/** 一張圖紙實例的繪圖選項（參考編號與標題欄資訊）。 */
function sheetRenderOptions(design: Design, s: Design['sheets'][number], index: number, opts: RenderOptions): RenderOptions {
  return { ...opts, instancePath: s.instancePath, fileName: s.file.split('/').pop() ?? s.file, sheetPath: s.namePath, page: Number(s.page) || index + 1, pageCount: design.sheets.length };
}

/** 每張圖紙實例一個 SVG（同一個圖紙檔被重複使用時，依實例各一張，因為參考編號不同）。 */
export function exportSvgPages(design: Design, opts: RenderOptions = {}): { path: string; svg: string }[] {
  return design.sheets.map((s, i) => ({ path: s.namePath, svg: sceneToSvg(buildScene(s.doc, sheetRenderOptions(design, s, i, opts))) }));
}

/** 整個階層合成一份多頁 PDF（每個圖紙實例一頁）。 */
export function exportPdf(design: Design, opts: RenderOptions = {}): Uint8Array {
  return scenesToPdf(
    design.sheets.map((s, i) => buildScene(s.doc, sheetRenderOptions(design, s, i, opts))),
    { title: design.projectName },
  );
}
