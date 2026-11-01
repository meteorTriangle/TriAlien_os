import type { ParseOptions } from '../sexpr/parse';
import { SList, list, sym } from '../sexpr/types';
import type { Vec2 } from '../geom/vec';
import { round6 } from '../units';
import { newUuid } from '../uuid';
import { extractBoard, readLayers, readNetTable, type BoardNet, type BoardShape, type LayerDef } from '../extract/board';
import { FORMAT, getAt, makePts, renewUuid, setAt, setHeader, yesNo } from './base';
import { EdaDocument, parseRoot } from './document';
import { gArc, gCircle, gLine, gPoly, gRect, grText, type GraphicStyle, type TextSpec } from './graphics';

export const PCB_ITEM_ORDER = ['footprint', 'gr_line', 'gr_rect', 'gr_circle', 'gr_arc', 'gr_poly', 'gr_curve', 'gr_text', 'gr_text_box', 'dimension', 'segment', 'arc', 'via', 'zone', 'group'] as const;
const PCB_TAIL = ['embedded_fonts', 'embedded_files'];

/** 標準層表（KiCad 的層編號固定；`copperLayers` = 2、4、6…）。 */
export function standardLayers(copperLayers = 2): LayerDef[] {
  if (copperLayers < 2 || copperLayers % 2 !== 0 || copperLayers > 32) throw new RangeError('copperLayers must be an even number from 2 to 32');
  const out: LayerDef[] = [{ id: 0, name: 'F.Cu', type: 'signal' }];
  for (let i = 1; i <= copperLayers - 2; i++) out.push({ id: 2 + 2 * i, name: `In${i}.Cu`, type: 'signal' });
  out.push({ id: 2, name: 'B.Cu', type: 'signal' });
  const user: [number, string, string?][] = [
    [9, 'F.Adhes', 'F.Adhesive'], [11, 'B.Adhes', 'B.Adhesive'], [13, 'F.Paste'], [15, 'B.Paste'], [5, 'F.SilkS', 'F.Silkscreen'], [7, 'B.SilkS', 'B.Silkscreen'],
    [1, 'F.Mask'], [3, 'B.Mask'], [17, 'Dwgs.User', 'User.Drawings'], [19, 'Cmts.User', 'User.Comments'], [21, 'Eco1.User', 'User.Eco1'], [23, 'Eco2.User', 'User.Eco2'],
    [25, 'Edge.Cuts'], [27, 'Margin'], [31, 'F.CrtYd', 'F.Courtyard'], [29, 'B.CrtYd', 'B.Courtyard'], [35, 'F.Fab'], [33, 'B.Fab'],
  ];
  for (const [id, name, userName] of user) out.push({ id, name, type: 'user', userName });
  return out;
}

export interface CreateBoardOptions {
  copperLayers?: number;
  thickness?: number;
  paper?: string;
  title?: string;
  date?: string;
  rev?: string;
  company?: string;
}

export interface SegmentSpec {
  start: Vec2;
  end: Vec2;
  width: number;
  layer: string;
  net?: string;
  uuid?: string;
}

export interface ViaSpec {
  at: Vec2;
  size: number;
  drill: number;
  layers?: [string, string];
  net?: string;
  uuid?: string;
}

export interface ZoneSpec {
  net: string;
  layers: string[];
  outline: readonly Vec2[];
  name?: string;
  priority?: number;
  clearance?: number;
  minThickness?: number;
  /** `{ thermalGap, thermalBridgeWidth }`；省略使用 0.5／0.5。 */
  thermal?: { gap: number; bridgeWidth: number };
  /** 例如 `no_connect`、`full`；省略為預設熱釋放。 */
  connectPads?: 'yes' | 'no' | 'thru_hole_only' | 'full';
  uuid?: string;
}

export interface PlaceFootprintOptions {
  at: Vec2;
  angle?: number;
  /** 放在底層（目前僅改 `layer`，不鏡射子項；見 README 已知缺口）。 */
  reference?: string;
  value?: string;
  /** 焊盤編號 → net 名稱。 */
  nets?: Record<string, string> | Map<string, string>;
  /** 保留來源 uuid；預設全部重新產生。 */
  keepUuids?: boolean;
  path?: string;
}

export class BoardDoc extends EdaDocument {
  constructor(root: SList) {
    super('pcb', root);
  }

  static parse(text: string, opts?: ParseOptions): BoardDoc {
    return new BoardDoc(parseRoot(text, 'pcb', opts));
  }

  static create(o: CreateBoardOptions = {}): BoardDoc {
    const root = list('kicad_pcb');
    setHeader(root, FORMAT.pcb.version, FORMAT.pcb.generator, FORMAT.generatorVersion);
    root.push(list('general', list('thickness', o.thickness ?? 1.6), list('legacy_teardrops', yesNo(false))), list('paper', o.paper ?? 'A4'));
    if (o.title || o.date || o.rev || o.company) {
      const tb = list('title_block');
      if (o.title !== undefined) tb.push(list('title', o.title));
      if (o.date !== undefined) tb.push(list('date', o.date));
      if (o.rev !== undefined) tb.push(list('rev', o.rev));
      if (o.company !== undefined) tb.push(list('company', o.company));
      root.push(tb);
    }
    const layers = list('layers');
    for (const l of standardLayers(o.copperLayers ?? 2)) layers.push(new SList([sym(String(l.id)), l.name, sym(l.type), ...(l.userName ? [l.userName] : [])]));
    root.push(layers, list('setup', list('pad_to_mask_clearance', 0), list('allow_soldermask_bridges_in_footprints', yesNo(false))), list('embedded_fonts', yesNo(false)));
    return new BoardDoc(root);
  }

  layers(): LayerDef[] {
    return readLayers(this.root);
  }

  /** 舊格式（KiCad 9 以前）的 `(net N "name")` 網路表；KiCad 10 沒有，回傳空陣列。 */
  netTable(): BoardNet[] {
    return readNetTable(this.root);
  }

  shape(): BoardShape {
    return extractBoard(this.root);
  }

  footprintNodes(): SList[] {
    return this.children('footprint');
  }

  segmentNodes(): SList[] {
    return this.children('segment');
  }

  viaNodes(): SList[] {
    return this.children('via');
  }

  zoneNodes(): SList[] {
    return this.children('zone');
  }

  private put(node: SList): SList {
    this.insertTop(node, PCB_ITEM_ORDER, PCB_TAIL);
    return node;
  }

  addSegment(s: SegmentSpec): SList {
    const n = list('segment', list('start', round6(s.start.x), round6(s.start.y)), list('end', round6(s.end.x), round6(s.end.y)), list('width', s.width), list('layer', s.layer));
    if (s.net !== undefined) n.push(list('net', s.net));
    n.push(list('uuid', s.uuid ?? newUuid()));
    return this.put(n);
  }

  addArcTrack(start: Vec2, mid: Vec2, end: Vec2, width: number, layer: string, net?: string): SList {
    const n = list('arc', list('start', round6(start.x), round6(start.y)), list('mid', round6(mid.x), round6(mid.y)), list('end', round6(end.x), round6(end.y)), list('width', width), list('layer', layer));
    if (net !== undefined) n.push(list('net', net));
    n.push(list('uuid', newUuid()));
    return this.put(n);
  }

  addVia(v: ViaSpec): SList {
    const n = list('via', list('at', round6(v.at.x), round6(v.at.y)), list('size', v.size), list('drill', v.drill), list('layers', ...(v.layers ?? ['F.Cu', 'B.Cu'])));
    if (v.net !== undefined) n.push(list('net', v.net));
    n.push(list('uuid', v.uuid ?? newUuid()));
    return this.put(n);
  }

  addLine(a: Vec2, b: Vec2, s: GraphicStyle): SList {
    return this.put(gLine('gr_', a, b, s));
  }

  addRect(a: Vec2, b: Vec2, s: GraphicStyle): SList {
    return this.put(gRect('gr_', a, b, s));
  }

  addCircle(c: Vec2, edge: Vec2, s: GraphicStyle): SList {
    return this.put(gCircle('gr_', c, edge, s));
  }

  addArc(a: Vec2, mid: Vec2, b: Vec2, s: GraphicStyle): SList {
    return this.put(gArc('gr_', a, mid, b, s));
  }

  addPoly(pts: readonly Vec2[], s: GraphicStyle): SList {
    return this.put(gPoly('gr_', pts, s));
  }

  addText(t: TextSpec): SList {
    return this.put(grText(t));
  }

  /** 在 Edge.Cuts 畫矩形板框。 */
  addBoardRect(a: Vec2, b: Vec2, width = 0.05): SList {
    return this.addRect(a, b, { layer: 'Edge.Cuts', width });
  }

  addZone(z: ZoneSpec): SList {
    const n = list('zone', list('net', z.net));
    if (z.layers.length === 1) n.push(list('layer', z.layers[0]!));
    else n.push(list('layers', ...z.layers));
    n.push(list('uuid', z.uuid ?? newUuid()));
    if (z.name !== undefined) n.push(list('name', z.name));
    n.push(list('hatch', sym('edge'), 0.5), list('priority', z.priority ?? 0));
    const cp = list('connect_pads');
    if (z.connectPads && z.connectPads !== 'yes') cp.push(sym(z.connectPads === 'thru_hole_only' ? 'thru_hole_only' : z.connectPads === 'full' ? 'yes' : 'no'));
    cp.push(list('clearance', z.clearance ?? 0.5));
    n.push(cp, list('min_thickness', z.minThickness ?? 0.25), list('filled_areas_thickness', yesNo(false)));
    n.push(list('fill', sym('yes'), list('thermal_gap', z.thermal?.gap ?? 0.5), list('thermal_bridge_width', z.thermal?.bridgeWidth ?? 0.5)));
    n.push(list('polygon', makePts(z.outline)));
    return this.put(n);
  }

  /**
   * 把 .kicad_mod 的封裝放到板上（深拷貝）：設定位置／角度／參考編號，焊盤角度轉成絕對角度，
   * 指派 net（`nets` 以焊盤編號為鍵），並為所有子節點產生新 uuid。
   */
  placeFootprint(def: SList, o: PlaceFootprintOptions): SList {
    const fp = def.clone();
    fp.head === 'module' && (fp.items[0] = sym('footprint'));
    for (const k of ['version', 'generator', 'generator_version']) fp.removeChild(k);
    const angle = o.angle ?? 0;
    if (!o.keepUuids) {
      const walk = (l: SList): void => {
        for (const c of l.lists()) {
          if (c.head === 'uuid' || c.head === 'tstamp') continue;
          if (c.head === 'effects' || c.head === 'stroke' || c.head === 'pts' || c.head === 'font') continue;
          if (['pad', 'fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve', 'fp_text', 'property'].includes(c.head) && !c.child('uuid') && c.head !== 'property') c.push(list('uuid', newUuid()));
          else if (c.head === 'pad') renewUuid(c);
        }
      };
      walk(fp);
      const hasUuid = fp.child('uuid');
      if (hasUuid) renewUuid(fp);
      else {
        const layerIdx = fp.items.findIndex((x) => x instanceof SList && x.head === 'layer');
        fp.items.splice(layerIdx + 1, 0, list('uuid', newUuid()));
      }
    }
    // KiCad 10：uuid 在 layer 之後、at 在 uuid 之後
    const uuidIdx = fp.items.findIndex((x) => x instanceof SList && x.head === 'uuid');
    const layerIdx = fp.items.findIndex((x) => x instanceof SList && x.head === 'layer');
    const atNode = list('at', round6(o.at.x), round6(o.at.y));
    if (angle !== 0) atNode.push(angle);
    fp.items.splice(Math.max(uuidIdx, layerIdx) + 1, 0, atNode);
    const nets = o.nets instanceof Map ? o.nets : new Map(Object.entries(o.nets ?? {}));
    for (const pad of fp.children('pad')) {
      const a = getAt(pad);
      if (angle !== 0 || a.angle !== 0) setAt(pad, { x: a.x, y: a.y, angle: round6(a.angle + angle) });
      const net = nets.get(pad.argText(0) ?? '');
      if (net !== undefined && net !== '') {
        const nn = list('net', net);
        const items = pad.items;
        let at = -1;
        for (let i = items.length - 1; i >= 1; i--) {
          const it = items[i];
          if (it instanceof SList && ['layers', 'remove_unused_layers', 'roundrect_rratio', 'chamfer_ratio', 'chamfer', 'solder_mask_margin', 'solder_paste_margin', 'clearance', 'zone_connect', 'thermal_bridge_angle', 'thermal_gap', 'thermal_width'].includes(it.head)) {
            at = i + 1;
            break;
          }
        }
        items.splice(at < 0 ? items.length : at, 0, nn);
      }
    }
    for (const t of fp.children('property')) {
      const a = getAt(t);
      if (angle !== 0 && t.child('at')) setAt(t, { x: a.x, y: a.y, angle: round6(a.angle + angle) });
      if (o.reference !== undefined && t.argText(0) === 'Reference') t.items[2] = o.reference;
      if (o.value !== undefined && t.argText(0) === 'Value') t.items[2] = o.value;
    }
    if (o.path !== undefined) {
      const pathNode = list('path', o.path);
      const idx = fp.items.findIndex((x, i) => i > 0 && x instanceof SList && x.head !== 'property' && x.head !== 'layer' && x.head !== 'uuid' && x.head !== 'at' && x.head !== 'descr' && x.head !== 'tags');
      fp.items.splice(idx < 0 ? fp.items.length : idx, 0, pathNode);
    }
    return this.put(fp);
  }

  /** 所有 net 名稱（KiCad 10 由使用處收集；舊格式含網路表）。 */
  netNames(): string[] {
    const s = new Set<string>();
    for (const n of this.netTable()) if (n.name !== '') s.add(n.name);
    const sh = this.shape();
    for (const t of sh.tracks) if (t.net) s.add(t.net);
    for (const v of sh.vias) if (v.net) s.add(v.net);
    for (const z of sh.zones) if (z.net) s.add(z.net);
    for (const f of sh.footprints) for (const p of f.pads) if (p.net) s.add(p.net);
    return [...s].sort();
  }
}

