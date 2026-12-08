// DRC 結果的資料結構與 kicad-cli `pcb drc --format json` 相同格式的輸出（15-F）。
import type { SList, Vec2 } from '@webos/eda-core';

export interface DrcItem {
  /** 與 kicad-cli 相同的描述，例如 `Pad 15 [Net-(J1-MP1)] of J1 on F.Cu`。 */
  description: string;
  /** 物件的位置（焊盤中心、走線起點、圓弧的圓心、多邊形第一點…，見 describe.ts）。 */
  pos: Vec2;
  uuid: string;
  /** 對應的節點（UI 跳轉用；序列化時略過）。 */
  node?: SList;
}

export interface DrcViolation {
  type: string;
  severity: 'error' | 'warning';
  description: string;
  items: DrcItem[];
  /** 標記的位置（畫布上的標記與排除清單的鍵）。 */
  marker: Vec2;
  /** 標記所在的層（沒有時畫在最上層）。 */
  layer?: string;
  excluded: boolean;
  /** 排除時的註解（.kicad_pro 的 drc_exclusions 第二欄）。 */
  comment?: string;
}

export interface DrcReport {
  source: string;
  date: string;
  violations: DrcViolation[];
  unconnected: DrcViolation[];
  ignored: { key: string; description: string }[];
}

export interface KicadDrcItem {
  description: string;
  pos: { x: number; y: number };
  uuid: string;
}

export interface KicadDrcViolation {
  description: string;
  items: KicadDrcItem[];
  severity: string;
  type: string;
  excluded?: boolean;
}

export interface KicadDrcJson {
  $schema?: string;
  coordinate_units?: string;
  date?: string;
  ignored_checks: { description: string; key: string }[];
  included_severities?: string[];
  kicad_version?: string;
  schematic_parity: KicadDrcViolation[];
  source?: string;
  unconnected_items: KicadDrcViolation[];
  violations: KicadDrcViolation[];
}

/** 座標取到 nm（kicad-cli 輸出的精度）。 */
const r6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** 轉成 kicad-cli 的 JSON（`--severity-all`）。 */
export function drcToKicadJson(r: DrcReport): KicadDrcJson {
  const v = (x: DrcViolation): KicadDrcViolation => {
    const o: KicadDrcViolation = {
      description: x.description,
      items: x.items.map((i) => ({ description: i.description, pos: { x: r6(i.pos.x), y: r6(i.pos.y) }, uuid: i.uuid })),
      severity: x.severity,
      type: x.type,
    };
    if (x.excluded) o.excluded = true;
    return o;
  };
  return {
    $schema: 'https://schemas.kicad.org/drc.v1.json',
    coordinate_units: 'mm',
    date: r.date,
    ignored_checks: r.ignored.map((c) => ({ description: c.description, key: c.key })),
    included_severities: ['error', 'warning', 'exclusion'],
    kicad_version: '10.0.8',
    schematic_parity: [],
    source: r.source,
    unconnected_items: r.unconnected.map(v),
    violations: r.violations.map(v),
  };
}
