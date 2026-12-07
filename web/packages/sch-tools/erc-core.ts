import { extractSymbol, readSymbolInstance, type SList, type SymbolShape, type Vec2 } from '@webos/eda-core';
import type { SheetInst } from './design';
import { instanceRef } from './design';
import type { SchGraph } from './graph';
import type { ErcSettings } from './erc-settings';
import type { ErcItem, ErcSeverity, ErcViolation } from './erc-types';

export interface ErcContext {
  /** 已知的符號庫暱稱（專案與全域的 sym-lib-table）；省略時不檢查 `lib_symbol_issues`。 */
  symLibs?: ReadonlySet<string>;
  /** 已知的封裝庫暱稱；省略時不檢查 `footprint_link_issues`。 */
  fpLibs?: ReadonlySet<string>;
  /** 連線格（mm），預設 1.27。 */
  connectionGrid?: number;
  /** 專案的文字變數（`unresolved_variable` 用）；省略時不檢查。 */
  textVariables?: ReadonlyMap<string, string>;
  /** 專案定義的網路類別名稱（`net_settings.classes`）；省略時不檢查 `undefined_netclass`。 */
  netclasses?: ReadonlySet<string>;
  /** 做「未註記／重複參考編號」檢查（kicad-cli 不做這兩項，只有 KiCad 的 GUI 會做），預設 true。 */
  annotationChecks?: boolean;
}

/** 放在某個圖紙實例上的符號。 */
export interface Placed {
  node: SList;
  inst: SheetInst;
  ref: string;
  unit: number;
  bodyStyle: number;
  libId: string;
  /** `lib_id` 冒號之後的符號名稱（描述用）。 */
  libName: string;
  value: string;
  footprint: string;
  shape?: SymbolShape;
  isPower: boolean;
  at: Vec2;
  uuid: string;
  dnp: boolean;
  onBoard: boolean;
  inBom: boolean;
  properties: Map<string, string>;
}

/** 設計內所有符號（含電源符號）及其在該圖紙實例的 reference／unit。 */
export function placedSymbols(graph: SchGraph): Placed[] {
  const out: Placed[] = [];
  for (const inst of graph.design.sheets) {
    const shapes = new Map<string, SymbolShape | undefined>();
    for (const n of inst.doc.symbolNodes()) {
      const s = readSymbolInstance(n);
      const name = s.libName ?? s.libId;
      if (!shapes.has(name)) {
        const def = inst.doc.libSymbolNode(name) ?? inst.doc.libSymbolNode(s.libId);
        shapes.set(name, def ? extractSymbol(def) : undefined);
      }
      const shape = shapes.get(name);
      const { ref, unit } = instanceRef(s, inst);
      out.push({
        node: n,
        inst,
        ref,
        unit,
        bodyStyle: s.bodyStyle,
        libId: s.libId,
        libName: s.libId.includes(':') ? s.libId.slice(s.libId.indexOf(':') + 1) : s.libId,
        value: s.properties.get('Value') ?? '',
        footprint: s.properties.get('Footprint') ?? '',
        shape,
        isPower: shape ? shape.power !== 'none' : ref.startsWith('#'),
        at: s.at,
        uuid: s.uuid ?? '',
        dnp: s.dnp,
        onBoard: s.onBoard,
        inBom: s.inBom,
        properties: s.properties,
      });
    }
  }
  return out;
}

export class Collector {
  readonly out: ErcViolation[] = [];
  constructor(private settings: ErcSettings) {}
  /** `force`：嚴重度由規則本身決定（例如腳位衝突矩陣的「錯誤」）；規則表為 ignore 時仍略過。 */
  add(type: string, description: string, items: ErcItem[], sheet: SheetInst, force?: ErcSeverity): void {
    const sev = this.settings.severities[type] ?? 'error';
    if (sev === 'ignore') return;
    this.out.push({ type, severity: force ?? sev, description, items, sheet, excluded: false });
  }
}

export const symItem = (p: Placed, description?: string): ErcItem => ({
  description: description ?? `Symbol ${p.ref} [${p.libName}]`,
  pos: p.at,
  uuid: p.uuid,
  node: p.node,
  sheet: p.inst,
});

export interface ErcEnv {
  graph: SchGraph;
  settings: ErcSettings;
  ctx: ErcContext;
  placed: Placed[];
  c: Collector;
}
