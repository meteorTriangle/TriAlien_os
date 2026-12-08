// DRC 用的電路板模型（15-F）：在 extractBoard 的結果上加上每個物件的描述與位置（與 kicad-cli 的 JSON 相同）。
// 規則都由 kicad-cli 10.0.8 對 19 塊 demo 板的輸出歸納（DECISIONS D15-16）：
//  - 層名用使用者名稱（`(2 "B.Cu" signal "bottom_copper")` 顯示 bottom_copper）；多層依層編號排序，
//    兩層「A and B」、三層「A, B and C」、更多「A, B and N more」。
//  - 位置：焊盤中心、走線起點、圓弧走線的圓心（取到 0.1 µm）、圓弧圖形的圓心（取到 nm）、圓的圓心、矩形的起點、多邊形與覆銅外框的第一點、
//    過孔、封裝、文字與欄位的位置。
import { arcGeometry, atomText, unescapeLabel, extractBoard, readLayers, readNetName, readNetTable, uuidOf, vRotate, type BoardShape, type LayerDef, type PlacedFootprint, type PlacedPad, type SList, type Track, type Vec2, type Via, type ZoneShape } from '@webos/eda-core';
import type { DrcItem } from './types';

const r6 = (n: number): number => Math.round(n * 1e6) / 1e6;
const fmt4 = (n: number): string => n.toFixed(4);

export interface DrcFootprint {
  node: SList;
  placed: PlacedFootprint;
  ref: string;
  value: string;
  at: Vec2;
  angle: number;
}

export class DrcBoard {
  readonly shape: BoardShape;
  readonly layers: LayerDef[];
  readonly footprints: DrcFootprint[] = [];
  /** 節點 → 所屬封裝。 */
  readonly fpOf = new Map<SList, DrcFootprint>();
  /** uuid → 節點。 */
  readonly byUuid = new Map<string, SList>();
  readonly padOf = new Map<SList, PlacedPad>();
  readonly trackOf = new Map<SList, Track>();
  readonly viaOf = new Map<SList, Via>();
  readonly zoneOf = new Map<SList, ZoneShape>();
  private readonly netTable: Map<number, string>;
  private readonly layerId = new Map<string, number>();
  private readonly layerUser = new Map<string, string>();

  constructor(readonly root: SList) {
    this.shape = extractBoard(root);
    this.layers = readLayers(root);
    for (const l of this.layers) {
      this.layerId.set(l.name, l.id);
      if (l.userName) this.layerUser.set(l.name, l.userName);
    }
    this.netTable = new Map(readNetTable(root).map((n) => [n.code, n.name] as const));
    let fi = 0;
    for (const c of root.lists()) {
      if (c.head !== 'footprint' && c.head !== 'module') continue;
      const placed = this.shape.footprints[fi++]!;
      const f: DrcFootprint = { node: c, placed, ref: placed.reference, value: placed.shape.value, at: placed.at, angle: placed.angle };
      this.footprints.push(f);
      const walk = (n: SList): void => {
        for (const k of n.lists()) {
          this.fpOf.set(k, f);
          walk(k);
        }
      };
      walk(c);
      for (const p of placed.pads) this.padOf.set(p.pad.node, p);
    }
    for (const t of this.shape.tracks) this.trackOf.set(t.node, t);
    for (const v of this.shape.vias) this.viaOf.set(v.node, v);
    for (const z of this.shape.zones) this.zoneOf.set(z.node, z);
    const index = (n: SList): void => {
      for (const k of n.lists()) {
        if (k.head === 'uuid' || k.head === 'tstamp') {
          const u = k.argText(0);
          if (u && !this.byUuid.has(u)) this.byUuid.set(u, n);
        } else index(k);
      }
    };
    index(root);
  }

  /** 層的顯示名稱（有使用者名稱時用它）。 */
  layerName(l: string): string {
    return this.layerUser.get(l) ?? l;
  }

  /** 依層編號排序後的層清單描述。 */
  layerList(ls: readonly string[]): string {
    const names = [...new Set(ls)].sort((a, b) => (this.layerId.get(a) ?? 999) - (this.layerId.get(b) ?? 999)).map((l) => this.layerName(l));
    if (names.length <= 1) return names[0] ?? '';
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
    return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
  }

  netOf(n: SList): string | undefined {
    return readNetName(n, this.netTable) ?? n.text('net_name');
  }

  /** 封裝本地座標 → 板座標。 */
  toBoard(n: SList, p: Vec2): Vec2 {
    const f = this.fpOf.get(n);
    if (!f) return p;
    const r = vRotate(p, f.angle);
    return { x: r.x + f.at.x, y: r.y + f.at.y };
  }

  item(n: SList): DrcItem {
    return { description: this.describe(n), pos: this.pos(n), uuid: uuidOf(n) ?? '', node: n };
  }

  describe(n: SList): string {
    const f = this.fpOf.get(n);
    const net = (): string => (this.netOf(n) ? unescapeLabel(this.netOf(n)!) : '<no net>');
    const layer = (): string => this.layerName(n.text('layer') ?? '');
    switch (n.head) {
      case 'footprint':
      case 'module':
        return `Footprint ${this.footprints.find((x) => x.node === n)?.ref ?? ''}`;
      case 'pad':
        return this.describePad(n);
      case 'segment': {
        const t = this.trackOf.get(n);
        return `Track [${net()}] on ${layer()}, length ${fmt4(t ? trackLength(t) : 0)} mm`;
      }
      case 'arc': {
        const t = this.trackOf.get(n);
        return `Track (arc) [${net()}] on ${layer()}, length ${fmt4(t ? trackLength(t) : 0)} mm`;
      }
      case 'via': {
        const v = this.viaOf.get(n);
        const kind = v?.type === 'blind' ? 'Blind via' : v?.type === 'buried' ? 'Buried via' : v?.type === 'micro' ? 'Micro via' : 'Via';
        const ls = v?.layers ?? ['F.Cu', 'B.Cu'];
        return `${kind} [${net()}] on ${this.layerName(ls[0])} - ${this.layerName(ls[1])}`;
      }
      case 'zone': {
        const z = this.zoneOf.get(n);
        const name = z?.name ? `'${z.name}' ` : '';
        if (z?.keepout) return `Rule Area ${name}on ${this.layerList(z.layers.length ? z.layers : [])}`.replace('  ', ' ');
        return `Zone ${name}[${net()}] on ${this.layerList(z?.layers ?? [])}, priority ${z?.priority ?? 0}`;
      }
      case 'property': {
        const name = n.argText(0) ?? '';
        if (!f) return `${name} field`;
        if (name === 'Reference') return `Reference field of ${f.ref}`;
        return `${name} field of ${f.ref} (${n.argText(1) ?? ''})`;
      }
      case 'fp_text': {
        const kind = n.argText(0);
        if (kind === 'reference') return `Reference field of ${f?.ref ?? ''}`;
        if (kind === 'value') return `Value field of ${f?.ref ?? ''} (${n.argText(1) ?? ''})`;
        return `Footprint text of ${f?.ref ?? ''} (${n.argText(1) ?? ''})`;
      }
      case 'gr_text':
        return `PCB text '${n.argText(0) ?? ''}' on ${layer()}`;
      default: {
        const kind = SHAPE_NAMES[n.head.replace(/^(fp|gr)_/, '')];
        if (kind) {
          const l = n.text('layer') ?? '';
          const netPart = l.endsWith('.Cu') ? ` [${net()}]` : '';
          return f ? `${kind}${netPart} of ${f.ref} on ${layer()}` : `${kind}${netPart} on ${layer()}`;
        }
        return n.head;
      }
    }
  }

  private describePad(n: SList): string {
    const p = this.padOf.get(n);
    const f = this.fpOf.get(n);
    const ref = f?.ref ?? '';
    const num = p?.pad.number ?? n.argText(0) ?? '';
    const type = p?.pad.type ?? atomText(n.arg(1));
    const net = this.netOf(n) ? unescapeLabel(this.netOf(n)!) : '<no net>';
    const numPart = num ? ` ${num}` : '';
    if (type === 'np_thru_hole') return `NPTH pad of ${ref}`;
    if (type === 'thru_hole') return `PTH pad${numPart} [${net}] of ${ref}`;
    const cu = (p?.copperLayers.length ? p.copperLayers : (p?.pad.layers ?? [])).slice().sort((a, b) => (this.layerId.get(a) ?? 999) - (this.layerId.get(b) ?? 999));
    return `Pad${numPart} [${net}] of ${ref} on ${this.layerName(cu[0] ?? '')}`;
  }

  pos(n: SList): Vec2 {
    const pt = (h: string): Vec2 | undefined => {
      const c = n.child(h);
      return c ? { x: c.argNum(0), y: c.argNum(1) } : undefined;
    };
    switch (n.head) {
      case 'footprint':
      case 'module':
        return this.footprints.find((x) => x.node === n)?.at ?? { x: 0, y: 0 };
      case 'pad': {
        // 焊盤的位置是錨點（不含鑽孔偏移：RoyalBlue J2 的 (drill 1 (offset -0.21 0)) 報在錨點上）
        const pp = this.padOf.get(n);
        if (!pp) return { x: 0, y: 0 };
        const off = pp.pad.drill?.offset;
        if (!off || (off.x === 0 && off.y === 0)) return pp.geometry.at;
        const o = vRotate(off, pp.geometry.rotation);
        return { x: pp.geometry.at.x - o.x, y: pp.geometry.at.y - o.y };
      }
      case 'segment':
        return pt('start')!;
      case 'arc': {
        // 圓弧走線的位置是圓心，KiCad 多半輸出到 0.1 µm（jetson、RoyalBlue NFC 75 條弧 67 條相同；
        // 其餘 8 條是精確圓心或差 0.1 µm，DECISIONS D15-18 的已知差異）
        const c = arcCenter(pt('start')!, pt('mid')!, pt('end')!);
        return c ? roundedCenter(c) : pt('start')!;
      }
      case 'via':
        return pt('at')!;
      case 'zone':
        return this.zoneOf.get(n)?.outline[0] ?? { x: 0, y: 0 };
      case 'property':
      case 'fp_text':
      case 'gr_text': {
        const a = pt('at') ?? { x: 0, y: 0 };
        return n.head === 'gr_text' ? a : this.toBoard(n, a);
      }
      default: {
        const kind = n.head.replace(/^(fp|gr)_/, '');
        let p: Vec2 | undefined;
        if (kind === 'line' || kind === 'rect') p = pt('start');
        else if (kind === 'circle') p = pt('center');
        else if (kind === 'arc') {
          const c = arcCenter(pt('start')!, pt('mid')!, pt('end')!);
          // 三點共線的圓弧：KiCad 的圓心落在座標下限（silk c6 報 -2147.483548）
          if (!c) return { x: -2147.483548, y: -2147.483548 };
          // 板上的圓弧（gr_arc）同走線，圓心取到 0.1 µm（One-Air-Max、silk 實驗板）；封裝內的照本地座標算到 nm
          if (n.head === 'gr_arc') return roundedCenter(c);
          p = c;
        } else if (kind === 'poly' || kind === 'curve') {
          const xy = n.child('pts')?.child('xy');
          if (xy) p = { x: xy.argNum(0), y: xy.argNum(1) };
        }
        if (!p) p = pt('at') ?? pt('start') ?? { x: 0, y: 0 };
        const b = this.toBoard(n, p);
        return kind === 'arc' ? { x: r6(b.x), y: r6(b.y) } : b;
      }
    }
  }
}

const SHAPE_NAMES: Record<string, string> = { line: 'Segment', arc: 'Arc', circle: 'Circle', rect: 'Rectangle', poly: 'Polygon', curve: 'Bezier' };

const roundedCenter = (c: Vec2): Vec2 => ({ x: Math.round(c.x * 1e4) / 1e4, y: Math.round(c.y * 1e4) / 1e4 });

/**
 * 走線長度。圓弧照 KiCad 的輸出推得：圓心取到 0.1 µm（同 pos），半徑＝起點到該圓心，角度＝起點經中點到終點繞該圓心的角度
 * （75 條弧 74 條第 4 位相同；用精確弧長只有 60 條，同樣的弧在不同位置 KiCad 會寫 0.5222 或 0.5223）。
 */
export function trackLength(t: Track): number {
  if (t.kind === 'arc' && t.mid) {
    const c0 = arcCenter(t.start, t.mid, t.end);
    if (c0) {
      const c = roundedCenter(c0);
      const ang = (p: Vec2): number => Math.atan2(p.y - c.y, p.x - c.x);
      const norm = (a: number): number => (a <= -Math.PI ? a + 2 * Math.PI : a > Math.PI ? a - 2 * Math.PI : a);
      const sweep = Math.abs(norm(ang(t.mid) - ang(t.start)) + norm(ang(t.end) - ang(t.mid)));
      return Math.hypot(t.start.x - c.x, t.start.y - c.y) * sweep;
    }
  }
  return Math.hypot(t.end.x - t.start.x, t.end.y - t.start.y);
}

/** 三點弧的圓心（共線時沒有）。 */
function arcCenter(a: Vec2, m: Vec2, b: Vec2): Vec2 | undefined {
  const g = arcGeometry({ start: a, mid: m, end: b });
  return g.degenerate ? undefined : g.center;
}
