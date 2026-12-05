import { buildSchConnectivity, connectivityToNetlist, type SchConnectivity } from '@webos/eda-core';
import type { Design } from './design';
import { buildScene, type RenderOptions } from './render';
import { sceneToSvg } from './svg';
import { scenesToPdf } from './pdf';

/** 連通性（eda-core，已與 kicad-cli 比對）；`includeOffBoard` 預設 false，與 kicad-cli 網表一致。 */
export function designConnectivity(design: Design, opts: { includeOffBoard?: boolean } = {}): SchConnectivity {
  return buildSchConnectivity(design.root, { loadSheet: design.loadSheet, projectName: design.projectName, includeOffBoard: opts.includeOffBoard });
}

export type NetlistFormat = 'kicadsexpr' | 'orcadpcb2' | 'cadstar' | 'spice';

/** KiCad S-expression 網表（`kicad-cli sch export netlist --format kicadsexpr` 的格式）。 */
export function exportNetlist(design: Design, opts: { includeOffBoard?: boolean; source?: string; format?: NetlistFormat } = {}): string {
  const c = designConnectivity(design, opts);
  const fmt = opts.format ?? 'kicadsexpr';
  if (fmt === 'kicadsexpr') return connectivityToNetlist(c, opts.source ?? design.rootFile).serialize();
  if (fmt === 'orcadpcb2') {
    const lines = ['( { OrCAD/PCB II Netlist }'];
    for (const comp of c.components) lines.push(` ( ${comp.ref} ${comp.footprint || 'UNKNOWN'} ${comp.ref} ${comp.value}`);
    lines.push(')');
    return lines.join('\n') + '\n';
  }
  if (fmt === 'cadstar') {
    const lines = ['.HEA', `.TIM ${new Date().toISOString()}`, '.APP "TriAlien_os"'];
    for (const comp of c.components) lines.push(`.ADD_COM ${comp.ref} "${comp.value}"`);
    for (const net of c.nets) {
      if (!net.pins.length) continue;
      lines.push(`.ADD_TER ${net.pins.map((n) => `${n.ref}.${n.number}`).join(' ')} "${net.name}"`);
    }
    lines.push('.END');
    return lines.join('\n') + '\n';
  }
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
