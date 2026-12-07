import type { SList, Vec2 } from '@webos/eda-core';
import type { SheetInst } from './design';
import type { GItem } from './graph';
import { PIN_SHAPE_LABEL, PIN_TYPE_LABEL } from './erc-settings';

export type ErcSeverity = 'error' | 'warning';

export interface ErcItem {
  /** 與 kicad-cli 相同風格的描述，例如 `Symbol R1 Pin 2 [~, Passive, Line]`。 */
  description: string;
  pos: Vec2;
  uuid: string;
  /** 對應的物件（供 UI 跳轉；序列化成 JSON 時略過）。 */
  node?: SList;
  sheet?: SheetInst;
}

export interface ErcViolation {
  type: string;
  severity: ErcSeverity;
  description: string;
  items: ErcItem[];
  /** 記錄在哪張圖紙（第一個項目所在的圖紙）。 */
  sheet: SheetInst;
  excluded: boolean;
}

export interface ErcReport {
  source: string;
  date: string;
  kicadVersion: string;
  violations: ErcViolation[];
  /** 依圖紙實例分組（與 kicad-cli 的 `sheets` 相同）。 */
  sheets: { path: string; uuidPath: string; violations: ErcViolation[] }[];
}

/** 長度的顯示：最多 3 位小數、至少 2 位（`12.70`、`13.678`），與 kicad-cli 相同。 */
const fmtLen = (n: number): string => {
  const s = n.toFixed(3);
  return s.endsWith('0') ? s.slice(0, -1) : s;
};

/** 物件在 ERC 項目中的描述（對齊 kicad-cli 的 `GetItemDescription`）。 */
export function describeItem(it: GItem, value?: string): string {
  switch (it.kind) {
    case 'pin': {
      const p = it.pin!;
      const kind = p.hidden ? 'Hidden pin' : 'Pin';
      const name = p.name !== '' ? `${p.name}, ` : '';
      return `Symbol ${p.ref} ${kind} ${p.number} [${name}${PIN_TYPE_LABEL[p.type] ?? p.type}, ${PIN_SHAPE_LABEL[p.shape] ?? p.shape}]`;
    }
    case 'label':
      return `Label '${it.text ?? ''}'`;
    case 'global':
      return `Global Label '${it.text ?? ''}'`;
    case 'hier':
      return `Hierarchical Label '${it.text ?? ''}'`;
    case 'directive': {
      const cls = it.node.children('property').find((p) => p.argText(0) === 'Netclass')?.argText(1);
      return cls ? `Directive Label [Net Class ${cls}]` : `Directive Label '${it.text ?? ''}'`;
    }
    case 'sheetpin':
      return `Hierarchical Sheet Pin '${it.text ?? ''}'`;
    case 'junction':
      return 'Junction';
    case 'noconnect':
      return 'No Connect';
    case 'busentry':
      return 'Bus to wire entry';
    case 'wire':
    case 'bus': {
      const a = it.at;
      const b = it.end ?? it.at;
      const len = Math.hypot(a.x - b.x, a.y - b.y);
      const orient = a.x === b.x ? 'Vertical ' : a.y === b.y ? 'Horizontal ' : '';
      return `${orient}${it.kind === 'bus' ? 'Bus' : 'Wire'}, length ${fmtLen(len)} mm`;
    }
    default:
      return value ?? it.kind;
  }
}

export function ercItem(it: GItem, extra?: { pos?: Vec2; description?: string }): ErcItem {
  return { description: extra?.description ?? describeItem(it), pos: extra?.pos ?? it.at, uuid: it.uuid ?? '', node: it.node, sheet: it.sheet };
}
