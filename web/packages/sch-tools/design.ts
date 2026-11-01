import type { ProjectDoc, SList, SchematicDoc } from '@webos/eda-core';

/** 以 `Sheetfile` 屬性值（相對於專案目錄）載入子圖；找不到回傳 undefined。 */
export type SheetLoader = (file: string) => SchematicDoc | undefined;

/** 階層中的一個圖紙實例（同一個檔案被多個 sheet 引用時，每個引用各是一個實例）。 */
export interface SheetInst {
  index: number;
  doc: SchematicDoc;
  /** 圖紙檔名（根圖為建立設計時給的檔名）。 */
  file: string;
  /** 以名稱組成的路徑，根圖 `/`，子圖 `/RP2040/`。 */
  namePath: string;
  /** 含 uuid 的路徑，根圖 `/<rootUuid>`，子圖 `/<rootUuid>/<sheetUuid>`。 */
  instancePath: string;
  parent?: SheetInst;
  /** 父圖中對應的 `(sheet …)` 節點。 */
  sheetNode?: SList;
  depth: number;
  page: string;
}

export interface Design {
  root: SchematicDoc;
  rootFile: string;
  sheets: SheetInst[];
  loadSheet: SheetLoader;
  project?: ProjectDoc;
  projectName: string;
  warnings: string[];
}

export interface LoadDesignOptions {
  rootFile?: string;
  project?: ProjectDoc;
  /** 專案名稱（`instances` 內的 project）；省略時由根檔名推得。 */
  projectName?: string;
  maxDepth?: number;
}

const stripExt = (f: string): string => f.replace(/^.*\//, '').replace(/\.kicad_sch$/, '');

/** 展開階層：回傳所有圖紙實例（前序，同層依檔案內的順序）。 */
export function loadDesign(root: SchematicDoc, loadSheet: SheetLoader = () => undefined, opts: LoadDesignOptions = {}): Design {
  const rootFile = opts.rootFile ?? 'root.kicad_sch';
  const warnings: string[] = [];
  const maxDepth = opts.maxDepth ?? 32;
  const sheets: SheetInst[] = [];
  const visit = (inst: SheetInst): void => {
    sheets.push(inst);
    if (inst.depth >= maxDepth) {
      warnings.push(`sheet nesting deeper than ${maxDepth} at ${inst.namePath}`);
      return;
    }
    for (const sh of inst.doc.sheets()) {
      const child = loadSheet(sh.file);
      if (!child) {
        warnings.push(`sheet file not found: ${sh.file}`);
        continue;
      }
      let cyc = false;
      for (let p: SheetInst | undefined = inst; p; p = p.parent) if (p.doc === child) cyc = true;
      if (cyc) {
        warnings.push(`recursive sheet reference: ${sh.file}`);
        continue;
      }
      const instancePath = `${inst.instancePath}/${sh.uuid ?? ''}`;
      const page = sh.instances.find((i) => i.path === inst.instancePath)?.page ?? sh.instances[0]?.page ?? '';
      visit({ index: -1, doc: child, file: sh.file, namePath: `${inst.namePath}${sh.name}/`, instancePath, parent: inst, sheetNode: sh.node, depth: inst.depth + 1, page });
    }
  };
  visit({ index: -1, doc: root, file: rootFile, namePath: '/', instancePath: `/${root.uuid}`, depth: 0, page: '1' });
  sheets.forEach((s, i) => (s.index = i));
  return { root, rootFile, sheets, loadSheet, project: opts.project, projectName: opts.projectName ?? stripExt(rootFile), warnings };
}

/** 取得符號在某個圖紙實例的 reference／unit（找不到實例路徑時退回 Reference 欄位）。 */
export function instanceRef(
  sym: { instances: { project: string; path: string; reference: string; unit: number }[]; properties: Map<string, string>; unit: number },
  inst: SheetInst,
): { ref: string; unit: number } {
  const hit = sym.instances.find((i) => i.path === inst.instancePath);
  if (hit) return { ref: hit.reference, unit: hit.unit };
  return { ref: sym.properties.get('Reference') ?? '?', unit: sym.unit };
}
