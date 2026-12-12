// 規則引擎（15-F）：自訂規則（.kicad_dru，後面的優先）＋ 網路類別 ＋ Board Setup，算出每個物件的約束值與來源文字。
import { capsulePolygon, circlePolygon, padOutline, pointInPolygon, polygonDistance, type SList, type Vec2 } from '@webos/eda-core';
import type { DrcBoard } from './model';
import { parseDru, type DruConstraint, type DruRule } from './dru';
import { evalCondition, wildcardMatch, type ExprObject, type ExprValue } from './expr';
import { NetClasses } from './netclass';

export interface RuleHit {
  value: number;
  rule: DruRule;
}

const TYPE_NAMES: Record<string, string> = {
  pad: 'Pad',
  via: 'Via',
  segment: 'Track',
  arc: 'Track',
  zone: 'Zone',
  footprint: 'Footprint',
  gr_text: 'Text',
  fp_text: 'Text',
  property: 'Text',
  gr_text_box: 'Text Box',
  fp_text_box: 'Text Box',
};

export class RuleEngine {
  readonly rules: DruRule[];
  readonly netclasses: NetClasses;
  private readonly objs = new Map<SList, ExprObject>();
  private readonly netSet: Set<string>;
  private readonly polyCache = new Map<SList, Vec2[][]>();

  constructor(
    readonly board: DrcBoard,
    project: unknown,
    dru?: string,
  ) {
    this.rules = dru ? parseDru(dru) : [];
    this.netclasses = new NetClasses(project);
    this.netSet = new Set(board.shape.nets.map((n) => n.name));
    for (const t of board.shape.tracks) if (t.net) this.netSet.add(t.net);
    for (const f of board.footprints) for (const p of f.placed.pads) if (p.net) this.netSet.add(p.net);
  }

  /** 規則的 layer 是否包含這一層（outer＝F.Cu／B.Cu、inner＝內層、或層名／使用者名稱）。 */
  private layerOk(r: DruRule, layer: string | undefined): boolean {
    if (!r.layer || !layer) return true;
    if (r.layer === 'outer') return layer === 'F.Cu' || layer === 'B.Cu';
    if (r.layer === 'inner') return /^In\d+\.Cu$/.test(layer);
    return r.layer === layer || this.board.layerName(layer) === r.layer;
  }

  /**
   * 這個約束類型與邊界（min／max／opt）由哪條規則決定：由後往前第一條層符合、條件為真、且有設定這個邊界的規則。
   */
  resolve(type: string, bound: 'min' | 'max' | 'opt', a: SList, b?: SList, layer?: string): RuleHit | undefined {
    for (let i = this.rules.length - 1; i >= 0; i--) {
      const r = this.rules[i]!;
      const c = r.constraints.find((k) => k.type === type && k[bound] !== undefined);
      if (!c || !this.layerOk(r, layer)) continue;
      const A = this.obj(a, layer);
      const B = b ? this.obj(b, layer) : undefined;
      if (evalCondition(r.condition, { A, B }) || (b && evalCondition(r.condition, { A: B, B: A }))) return { value: c[bound]!, rule: r };
    }
    return undefined;
  }

  /** 物件適用的某種約束（length／skew，16-M）：由後往前第一條層符合、條件為真、有這種約束的規則。 */
  constraintFor(type: string, a: SList, layer?: string): { rule: DruRule; constraint: DruConstraint } | undefined {
    for (let i = this.rules.length - 1; i >= 0; i--) {
      const r = this.rules[i]!;
      const c = r.constraints.find((k) => k.type === type);
      if (!c || !this.layerOk(r, layer)) continue;
      if (evalCondition(r.condition, { A: this.obj(a, layer) })) return { rule: r, constraint: c };
    }
    return undefined;
  }

  obj(n: SList, layer?: string): ExprObject {
    const key = n;
    const hit = layer ? undefined : this.objs.get(key);
    if (hit) return hit;
    const b = this.board;
    const net = (): string => b.netOf(n) ?? '';
    const o: ExprObject = {
      prop: (name): ExprValue => {
        switch (name) {
          case 'type':
            return TYPE_NAMES[n.head] ?? (n.head.startsWith('gr_') || n.head.startsWith('fp_') ? 'Graphic' : n.head);
          case 'netclass':
            return this.netclasses.nameOf(net() || undefined);
          case 'netname':
            return net();
          case 'layer':
            // 過孔沒有單一的 Layer 屬性：jetson 的 `A.Layer == B.Layer` 規則對過孔 vs 同層覆銅一次也沒套用
            // （約 730 組都沒報；走線、SMD 焊盤 vs 同層覆銅都有報）
            if (n.head === 'via') return undefined;
            return layer ?? n.text('layer') ?? '';
          case 'reference':
            return b.fpOf.get(n)?.ref ?? b.footprints.find((f) => f.node === n)?.ref ?? '';
          case 'name':
            return n.text('name') ?? '';
          case 'padtype': {
            const t = b.padOf.get(n)?.pad.type;
            return t === 'thru_hole' ? 'Through-hole' : t === 'smd' ? 'SMD' : t === 'connect' ? 'Edge connector' : t === 'np_thru_hole' ? 'NPTH, mechanical' : '';
          }
          case 'viatype': {
            const t = b.viaOf.get(n)?.type;
            return t === 'micro' ? 'Micro' : t === 'blind' || t === 'buried' ? 'Blind/buried' : 'Through';
          }
          default:
            return undefined;
        }
      },
      call: (fn, args): ExprValue => {
        switch (fn) {
          case 'intersectsarea':
          case 'insidearea':
          case 'enclosedbyarea':
            return this.intersectsArea(n, args[0] ?? '', fn === 'enclosedbyarea');
          case 'indiffpair':
            return this.inDiffPair(net(), args[0] ?? '*');
          case 'iscoupleddiffpair':
            return this.inDiffPair(net(), '*');
          case 'existsonlayer':
            return (n.text('layer') ?? '') === args[0];
          case 'isplated':
            return b.padOf.get(n)?.pad.type === 'thru_hole' || n.head === 'via';
          case 'memberoffootprint':
            return wildcardMatch(args[0] ?? '', b.fpOf.get(n)?.ref ?? '');
          case 'hasnetclass':
            return this.netclasses.of(net() || undefined).some((c) => wildcardMatch(args[0] ?? '', c.name));
          // 長度規則的 fromTo 在長度檢查裡另外算（推定：一般約束裡不會用到）
          case 'fromto':
            return false;
          default:
            return undefined;
        }
      },
    };
    if (!layer) this.objs.set(key, o);
    return o;
  }

  /** 差動對：網路名稱以 P／N 或 +／- 結尾且另一半存在；基底名稱符合萬用字元。 */
  inDiffPair(net: string, pattern: string): boolean {
    const m = /^(.*?)([PN+-])$/.exec(net);
    if (!m) return false;
    const other = m[2] === 'P' ? 'N' : m[2] === 'N' ? 'P' : m[2] === '+' ? '-' : '+';
    if (!this.netSet.has(m[1] + other)) return false;
    return wildcardMatch(pattern, m[1]!) || wildcardMatch(pattern, net);
  }

  /** 物件的外形（板座標的多邊形）。 */
  polys(n: SList): Vec2[][] {
    let v = this.polyCache.get(n);
    if (v) return v;
    const b = this.board;
    v = [];
    const p = b.padOf.get(n);
    const t = b.trackOf.get(n);
    const via = b.viaOf.get(n);
    const z = b.zoneOf.get(n);
    if (p) v = padOutline(p.geometry, 16);
    else if (via) v = [circlePolygon(via.at, via.size / 2, 16)];
    else if (t) v = [capsulePolygon(t.start, t.end, t.width, 4)];
    else if (z) v = [z.outline];
    this.polyCache.set(n, v);
    return v;
  }

  /** 物件是否與名為 name 的覆銅或規則區域相交（共用的層上）。 */
  intersectsArea(n: SList, name: string, enclosed = false): boolean {
    const mine = this.polys(n);
    if (!mine.length) return false;
    for (const z of this.board.shape.zones) {
      if (z.name !== name || z.outline.length < 3) continue;
      for (const poly of mine) {
        if (enclosed) {
          if (poly.every((q) => pointInPolygon(q, z.outline))) return true;
        } else if (poly.some((q) => pointInPolygon(q, z.outline)) || pointInPolygon(z.outline[0]!, poly) || polygonDistance(poly, z.outline) <= 1e-9) return true;
      }
    }
    return false;
  }
}
