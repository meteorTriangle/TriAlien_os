import { History } from '@webos/cmd';
import {
  EdaEditor,
  SCH_ITEM_ORDER,
  SchematicDoc,
  SList,
  arcBBox,
  arcGeometry,
  buildSymbol,
  effectsNode,
  extractSymbol,
  detachPlan,
  getAt,
  groupIndex,
  groupLeaves,
  groupMembers,
  list,
  makeGroup,
  newUuid,
  parse,
  renewUuid,
  serializeNode,
  setGroupLibId,
  setGroupMembers,
  readPts,
  round6,
  strokeNode,
  sym,
  symPin,
  symPolyline,
  yesNo,
  type LabelShape,
  type Vec2,
} from '@webos/eda-core';
import { symbolPinPositions } from './graph';
import { analyzeJunctions } from './junction';

export type { LabelShape };

const SCH_TAIL = ['sheet_instances', 'symbol_instances', 'embedded_fonts', 'embedded_files'];
const xy = (p: Vec2): SList => list('xy', round6(p.x), round6(p.y));
const fillNone = (): SList => list('fill', list('type', sym('none')));
const GRID = 1.27;

export interface SchEditorOptions {
  history?: History;
  /** `instances` 的專案名稱。 */
  projectName?: string;
  /** 這張圖紙的實例路徑（根圖 `/<uuid>`；子圖 `/<root uuid>/<sheet uuid>`），新放置的符號用它寫 `instances`。 */
  instancePath?: string;
  /** 畫導線後自動補 junction（預設 true）。 */
  autoJunction?: boolean;
}

export interface PlaceSymbolInput {
  /** `Library:Name`。 */
  libId: string;
  /** 來自符號庫的 `(symbol …)`；原理圖已有同名的 `lib_symbols` 時可省略。 */
  libSymbol?: SList;
  at: Vec2;
  angle?: number;
  mirror?: 'x' | 'y';
  unit?: number;
  bodyStyle?: number;
  /** 省略時為 `前綴?`（之後用 `annotate` 編號）；給 `true` 則立即取本圖紙內下一個可用編號。 */
  reference?: string | true;
  value?: string;
  footprint?: string;
  datasheet?: string;
  description?: string;
  fields?: Record<string, string>;
}

export type LabelKind = 'local' | 'global' | 'hierarchical' | 'directive' | 'netclass';

export interface AddLabelInput {
  kind: LabelKind;
  text: string;
  at: Vec2;
  angle?: number;
  shape?: LabelShape;
  /** netclass 旗標的 Netclass 欄位值。 */
  netclass?: string;
}

export type PowerStyle = 'gnd' | 'vcc' | 'flag';

/** 產生一個電源符號的庫定義（`power:NAME`）：隱藏的 power_in（旗標為 power_out）腳位在原點。 */
export function makePowerSymbol(name: string, style: PowerStyle = name.toUpperCase().includes('GND') ? 'gnd' : 'vcc'): SList {
  const out = style === 'flag';
  const g =
    style === 'gnd'
      ? [symPolyline([{ x: 0, y: 0 }, { x: 0, y: -1.27 }]), symPolyline([{ x: -1.27, y: -1.27 }, { x: 1.27, y: -1.27 }]), symPolyline([{ x: -0.762, y: -1.778 }, { x: 0.762, y: -1.778 }]), symPolyline([{ x: -0.254, y: -2.286 }, { x: 0.254, y: -2.286 }])]
      : style === 'vcc'
        ? [symPolyline([{ x: 0, y: 0 }, { x: 0, y: 1.27 }]), symPolyline([{ x: -0.762, y: 1.27 }, { x: 0, y: 2.54 }, { x: 0.762, y: 1.27 }, { x: -0.762, y: 1.27 }])]
        : [symPolyline([{ x: 0, y: 0 }, { x: 0, y: 1.27 }, { x: -1.016, y: 1.905 }, { x: 0, y: 2.54 }, { x: 1.016, y: 1.905 }, { x: 0, y: 1.27 }])];
  return buildSymbol({
    name,
    reference: out ? '#FLG' : '#PWR',
    value: name,
    power: 'global',
    description: out ? 'Special symbol for telling ERC where power comes from' : `Power symbol creates a global label with name "${name}"`,
    pinNamesOffset: 0,
    hidePinNames: true,
    hidePinNumbers: true,
    units: [
      { unit: 0, bodyStyle: 1, graphics: g },
      { unit: 1, bodyStyle: 1, pins: [symPin({ number: '1', name: out ? 'pwr' : name, type: out ? 'power_out' : 'power_in', at: { x: 0, y: 0 }, angle: style === 'gnd' ? 270 : 90, length: 0, hidden: true })] },
    ],
  });
}

/** bus 群組標籤：`PREFIX{A B C}`（沒有前綴時為 `{A B C}`）。 */
export function busGroupLabel(prefix: string, members: readonly string[]): string {
  return `${prefix}{${members.join(' ')}}`;
}

/** 以 90° 轉角連接各點的導線端點序列（先水平或先垂直）。 */
/** `ortho: false` 時不補直角（畫線模式 Free Angle／45° 已自行決定折點）。 */
export function orthoPath(points: readonly Vec2[], horizontalFirst = true, ortho = true): Vec2[] {
  if (!ortho) return points.map((p) => ({ ...p }));
  const out: Vec2[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const prev = out[out.length - 1];
    if (!prev) {
      out.push({ ...p });
      continue;
    }
    if (prev.x !== p.x && prev.y !== p.y) out.push(horizontalFirst ? { x: p.x, y: prev.y } : { x: prev.x, y: p.y });
    out.push({ ...p });
  }
  return out;
}

const snap = (v: number, g = GRID): number => Math.round(v / g) * g;
const key = (p: Vec2): string => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;

/** 原理圖的可復原編輯操作（建立在 `EdaEditor` 之上，每個操作都是一個復原步驟）。 */
export class SchEditor {
  readonly ed: EdaEditor;
  readonly projectName: string;
  readonly instancePath: string;
  autoJunction: boolean;

  constructor(
    readonly doc: SchematicDoc,
    opts: SchEditorOptions = {},
  ) {
    this.ed = new EdaEditor(doc, opts.history ?? new History());
    this.projectName = opts.projectName ?? '';
    this.instancePath = opts.instancePath ?? `/${doc.uuid}`;
    this.autoJunction = opts.autoJunction ?? true;
  }

  get history(): History {
    return this.ed.history;
  }

  undo(): boolean {
    return this.ed.undo();
  }

  redo(): boolean {
    return this.ed.redo();
  }

  /** 把 `fn` 內所有操作合成一個復原步驟。 */
  tx<T>(name: string, fn: () => T): T {
    return this.history.transaction(name, fn);
  }

  /** 以 `SchematicDoc` 的 `addXxx` 建立節點，再轉成可復原的插入（節點位置維持文件的標準順序）。 */
  private viaDoc(make: () => SList, name?: string): SList {
    const items = this.doc.root.items;
    const before = items.slice();
    const node = make();
    const index = items.indexOf(node);
    items.splice(0, items.length, ...before);
    return this.ed.insert(node, this.doc.root, index, name);
  }

  // ───────────── 符號 ─────────────

  /** 放置符號：視需要把庫符號嵌入 `lib_symbols`，建立欄位、腳位 uuid 與 instances。 */
  placeSymbol(o: PlaceSymbolInput): SList {
    return this.tx('place symbol', () => {
      if (o.libSymbol) this.embedLibSymbol(o.libId, o.libSymbol);
      const def = this.doc.libSymbolNode(o.libId);
      const prefix = def ? (extractSymbol(def).properties.get('Reference') ?? 'U') : 'U';
      const reference = o.reference === true ? this.nextReference(prefix) : (o.reference ?? `${prefix}?`);
      const node = this.viaDoc(
        () =>
          this.doc.addSymbol({
            libId: o.libId,
            at: { x: round6(o.at.x), y: round6(o.at.y) },
            angle: o.angle,
            mirror: o.mirror,
            unit: o.unit,
            bodyStyle: o.bodyStyle,
            reference,
            value: o.value,
            footprint: o.footprint,
            datasheet: o.datasheet,
            description: o.description,
            project: this.projectName,
            path: this.instancePath,
          }),
        'place symbol',
      );
      for (const [k, v] of Object.entries(o.fields ?? {})) this.setField(node, k, v);
      return node;
    });
  }

  /** 把庫符號嵌入 `lib_symbols`（以 `libId` 命名；已有同名的不動）。可復原。 */
  private embedLibSymbol(libId: string, def: SList): void {
    if (this.doc.libSymbolNode(libId)) return;
    const copy = def.clone();
    copy.items[1] = libId;
    let ls = this.doc.root.child('lib_symbols');
    if (!ls) {
      const header = new Set(['version', 'generator', 'generator_version', 'uuid', 'paper', 'title_block']);
      const items = this.doc.root.items;
      let at = 1;
      while (at < items.length && items[at] instanceof SList && header.has((items[at] as SList).head)) at++;
      ls = this.ed.insert(list('lib_symbols'), this.doc.root, at, 'add lib_symbols');
    }
    this.ed.insert(copy, ls, undefined, 'embed lib symbol');
  }

  /** 本圖紙內某個參考前綴的下一個可用編號，例如 `R3`。 */
  nextReference(prefix: string): string {
    const used = new Set<number>();
    const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`);
    for (const s of this.doc.symbols()) {
      const m = re.exec(s.instances.find((i) => i.path === this.instancePath)?.reference ?? s.properties.get('Reference') ?? '');
      if (m) used.add(Number(m[1]));
    }
    let n = 1;
    while (used.has(n)) n++;
    return `${prefix}${n}`;
  }

  /** 設定符號欄位（不存在就建立隱藏欄位）；Reference 同時更新 instances。 */
  setField(node: SList, name: string, value: string): void {
    this.ed.edit(`set ${name}`, node, () => this.doc.setSymbolProperty(node, name, value));
  }

  /** 修改標籤、文字、文字框的文字內容。 */
  setText(node: SList, text: string): void {
    this.ed.edit('edit text', node, () => void (node.items[1] = text));
  }

  /** 修改欄位值：符號用 `setField`（Reference 同步 instances），其他節點（圖紙）改 `(property …)`。 */
  setProperty(node: SList, name: string, value: string): void {
    if (node.head === 'symbol') this.setField(node, name, value);
    else this.ed.setProperty(node, name, value);
  }

  setUnit(node: SList, unit: number): void {
    this.ed.edit('set unit', node, () => {
      node.set('unit', [unit], ['at', 'mirror']);
      for (const pa of node.child('instances')?.children('project').flatMap((p) => p.children('path')) ?? []) pa.set('unit', [unit], ['reference']);
    });
  }

  // ───────────── 移動／旋轉／鏡射／刪除 ─────────────

  move(nodes: SList[], dx: number, dy: number): void {
    this.ed.move(nodes, round6(dx), round6(dy));
  }

  /** 移動符號並拉伸接在它們腳位上的導線端點（導線不屬於選取時）。 */
  drag(symbols: SList[], dx: number, dy: number): void {
    this.tx('drag', () => {
      const olds = new Set<string>();
      for (const s of symbols) for (const p of pinPoints(this.doc, s)) olds.add(key(p));
      const wires = this.doc.wires().concat(this.doc.buses());
      this.move(symbols, dx, dy);
      const moved: SList[] = [];
      for (const w of wires) {
        const pts = readPts(w.child('pts'));
        if (pts.length < 2) continue;
        if (olds.has(key(pts[0]!)) || olds.has(key(pts[1]!))) moved.push(w);
      }
      if (moved.length === 0) return;
      this.ed.edit('stretch wires', moved, () => {
        for (const w of moved) {
          const pts = readPts(w.child('pts'));
          const next = pts.map((p) => (olds.has(key(p)) ? { x: round6(p.x + dx), y: round6(p.y + dy) } : p));
          const pn = w.child('pts')!;
          pn.items.splice(1, pn.items.length - 1, ...next.map((p) => list('xy', p.x, p.y)));
        }
      });
    });
  }

  /**
   * 旋轉（度，逆時針為正）。`center` 省略時的樞紐依 KiCad 10.0.8 實測（`rec-rotate.sh`、`rec-rotate2.sh`，D12A-80）：
   * 單一導線／匯流排／兩點折線繞**終點**；單一矩形、多邊形（含規則區域）、圓、弧、Bezier 繞外框中心（對齊 0.635 mm 半格）；
   * 其他單一物件繞自己的位置（`at`）；多個物件繞選取外框中心（同樣對齊半格）。
   */
  rotate(nodes: SList[], deg = 90, center?: Vec2): void {
    const c = center ?? pivotOf(nodes, 'rotate');
    this.ed.rotate(nodes, deg, { x: c.x, y: c.y });
  }

  /** `axis` 'x'：上下翻轉（KiCad 的 mirror x）；'y'：左右翻轉。單一物件的樞紐是它的位置（導線＝起點、矩形＝start、多邊形＝第一點、圓與弧＝圓心），多個物件是選取外框中心（半格）。 */
  mirror(nodes: SList[], axis: 'x' | 'y', center?: Vec2): void {
    const c = center ?? pivotOf(nodes, 'mirror');
    if (axis === 'x') this.ed.mirrorVertical(nodes, c.y);
    else this.ed.mirrorHorizontal(nodes, c.x);
  }

  delete(nodes: SList[]): void {
    const groups = this.doc.root.children('group');
    if (groups.length === 0) return this.ed.remove(nodes, this.doc.root, 'delete');
    this.tx('delete', () => {
      // 刪掉的物件從群組拿掉；刪掉的群組連同底下的成員（推定同 PCB：剩不到兩個成員的群組一起刪除，detachPlan）
      const idx = groupIndex(this.doc.root);
      const gone = new Set(nodes);
      for (const n of nodes) if (n.head === 'group') for (const x of groupLeaves(idx, n)) gone.add(x);
      const uuids = new Set([...gone].map((n) => n.text('uuid') ?? '').filter(Boolean));
      const plan = detachPlan(idx, uuids);
      for (const [g, left] of plan.edit) this.ed.edit('group members', g, () => setGroupMembers(g, left));
      for (const g of plan.drop) gone.add(g);
      this.ed.remove([...gone], this.doc.root, 'delete');
    });
  }

  // ───────────── 導線、bus、junction ─────────────

  addWire(a: Vec2, b: Vec2): SList {
    const w = this.viaDoc(() => this.doc.addWire({ x: round6(a.x), y: round6(a.y) }, { x: round6(b.x), y: round6(b.y) }), 'add wire');
    return w;
  }

  /** 以直角連接各點畫導線，之後自動補 junction（`autoJunction`）。回傳新增的導線節點。 */
  addWirePath(points: readonly Vec2[], opts: { horizontalFirst?: boolean; autoJunction?: boolean; ortho?: boolean } = {}): SList[] {
    return this.tx('add wires', () => {
      const pts = orthoPath(points, opts.horizontalFirst ?? true, opts.ortho ?? true);
      const out: SList[] = [];
      for (let i = 1; i < pts.length; i++) if (pts[i - 1]!.x !== pts[i]!.x || pts[i - 1]!.y !== pts[i]!.y) out.push(this.addWire(pts[i - 1]!, pts[i]!));
      if (opts.autoJunction ?? this.autoJunction) this.updateJunctions({ remove: false });
      return out;
    });
  }

  addBus(a: Vec2, b: Vec2): SList {
    return this.viaDoc(() => this.doc.addBus({ x: round6(a.x), y: round6(a.y) }, { x: round6(b.x), y: round6(b.y) }), 'add bus');
  }

  addBusPath(points: readonly Vec2[], opts: { horizontalFirst?: boolean; ortho?: boolean } = {}): SList[] {
    return this.tx('add buses', () => {
      const pts = orthoPath(points, opts.horizontalFirst ?? true, opts.ortho ?? true);
      const out: SList[] = [];
      for (let i = 1; i < pts.length; i++) out.push(this.addBus(pts[i - 1]!, pts[i]!));
      if (this.autoJunction) this.updateJunctions({ remove: false });
      return out;
    });
  }

  /** bus 到導線的 45° 連接：`at` 為 bus 側端點，`size` 預設往右下 (2.54, 2.54)。 */
  addBusEntry(at: Vec2, size: Vec2 = { x: 2.54, y: 2.54 }): SList {
    return this.viaDoc(() => this.doc.addBusEntry(at, size), 'add bus entry');
  }

  addJunction(at: Vec2): SList {
    return this.viaDoc(() => this.doc.addJunction(at), 'add junction');
  }

  /**
   * 依 KiCad 規則（3 個以上端點／腳位，或導線端點碰到另一條導線中間）補上必要的 junction，
   * `remove` 為 true（預設）時刪掉多餘的。回傳新增與刪除的數量。
   */
  updateJunctions(opts: { add?: boolean; remove?: boolean } = {}): { added: number; removed: number } {
    const a = analyzeJunctions(this.doc);
    return this.tx('junctions', () => {
      let added = 0;
      let removed = 0;
      if (opts.add !== false) for (const p of a.missing) (this.addJunction(p), added++);
      if (opts.remove !== false && a.redundant.length > 0) {
        this.ed.remove(a.redundant, this.doc.root, 'remove junctions');
        removed = a.redundant.length;
      }
      return { added, removed };
    });
  }

  /** 刪除零長度導線，合併首尾相接、同方向且連接點上沒有其他東西的導線。回傳 { removed, merged }。 */
  cleanupWires(): { removed: number; merged: number } {
    return this.tx('clean up wires', () => {
      let removed = 0;
      let merged = 0;
      const zero = this.doc.wires().filter((w) => {
        const p = readPts(w.child('pts'));
        return p.length >= 2 && p[0]!.x === p[1]!.x && p[0]!.y === p[1]!.y;
      });
      if (zero.length > 0) {
        this.ed.remove(zero, this.doc.root, 'remove zero-length wires');
        removed = zero.length;
      }
      for (;;) {
        const wires = this.doc.wires();
        const at = new Map<string, SList[]>();
        const touch = (p: Vec2, n: SList): void => {
          const k = key(p);
          let a = at.get(k);
          if (!a) at.set(k, (a = []));
          a.push(n);
        };
        for (const w of wires) for (const p of readPts(w.child('pts'))) touch(p, w);
        const others = new Set<string>();
        for (const j of this.doc.junctions()) others.add(key({ x: j.child('at')!.argNum(0), y: j.child('at')!.argNum(1) }));
        for (const l of [...this.doc.labels(), ...this.doc.globalLabels(), ...this.doc.hierLabels(), ...this.doc.noConnects()]) others.add(key(getAt(l)));
        for (const s of this.doc.symbolNodes()) for (const p of pinPoints(this.doc, s)) others.add(key(p));
        let did = false;
        for (const [k, ws] of at) {
          if (ws.length !== 2 || others.has(k) || ws[0] === ws[1]) continue;
          const [p0, p1] = ws.map((w) => readPts(w.child('pts'))) as [Vec2[], Vec2[]];
          const horiz = p0[0]!.y === p0[1]!.y && p1[0]!.y === p1[1]!.y;
          const vert = p0[0]!.x === p0[1]!.x && p1[0]!.x === p1[1]!.x;
          if (!horiz && !vert) continue;
          const ends = [...p0, ...p1].filter((p) => key(p) !== k);
          if (ends.length !== 2) continue;
          const [first, second] = ws as [SList, SList];
          this.ed.edit('merge wires', first, () => {
            const pn = first.child('pts')!;
            pn.items.splice(1, pn.items.length - 1, list('xy', ends[0]!.x, ends[0]!.y), list('xy', ends[1]!.x, ends[1]!.y));
          });
          this.ed.remove(second, this.doc.root, 'merge wires');
          merged++;
          did = true;
          break;
        }
        if (!did) break;
      }
      return { removed, merged };
    });
  }

  addNoConnect(at: Vec2): SList {
    return this.viaDoc(() => this.doc.addNoConnect(at), 'add no-connect');
  }

  // ───────────── 標籤、電源、文字 ─────────────

  addLabel(o: AddLabelInput): SList {
    const angle = o.angle ?? 0;
    const shape = o.shape ?? 'bidirectional';
    switch (o.kind) {
      case 'local':
        return this.viaDoc(() => this.doc.addLabel(o.text, o.at, angle), 'add label');
      case 'global':
        return this.viaDoc(() => this.doc.addGlobalLabel(o.text, shape, o.at, angle), 'add global label');
      case 'hierarchical':
        return this.viaDoc(() => this.doc.addHierLabel(o.text, shape, o.at, angle), 'add hierarchical label');
      default: {
        // 方向標籤／netclass 旗標：寫成 `netclass_flag`
        const n = list(
          'netclass_flag',
          o.kind === 'netclass' ? '' : o.text,
          list('length', 2.54),
          list('shape', sym('round')),
          list('at', round6(o.at.x), round6(o.at.y), angle),
          list('fields_autoplaced', yesNo(true)),
          effectsNode({ justify: [angle === 180 || angle === 270 ? 'right' : 'left', 'bottom'] }),
          list('uuid', newUuid()),
        );
        if (o.kind === 'netclass') n.push(list('property', 'Netclass', o.netclass ?? o.text, list('at', round6(o.at.x), round6(o.at.y + 2.54), 0), effectsNode({ italic: true })));
        return this.ed.addTop(n, SCH_ITEM_ORDER, SCH_TAIL);
      }
    }
  }

  /** 放電源符號（沒給 `libSymbol` 時用 `makePowerSymbol` 產生 `power:NAME`）。 */
  addPower(name: string, at: Vec2, o: { angle?: number; libSymbol?: SList; style?: PowerStyle } = {}): SList {
    const libId = `power:${name}`;
    const libSymbol = o.libSymbol ?? (this.doc.libSymbolNode(libId) ? undefined : makePowerSymbol(name, o.style));
    return this.placeSymbol({ libId, libSymbol, at, angle: o.angle, value: name, reference: o.style === 'flag' ? '#FLG?' : '#PWR?' });
  }

  addText(text: string, at: Vec2, o: { angle?: number } = {}): SList {
    return this.viaDoc(() => this.doc.addText(text, at, o.angle ?? 0), 'add text');
  }

  addTextBox(text: string, at: Vec2, size: Vec2, o: { angle?: number } = {}): SList {
    const n = list(
      'text_box',
      text,
      list('exclude_from_sim', yesNo(false)),
      list('at', round6(at.x), round6(at.y), o.angle ?? 0),
      list('size', round6(size.x), round6(size.y)),
      list('margins', 0.9525, 0.9525, 0.9525, 0.9525),
      strokeNode(0, 'solid'),
      list('fill', list('type', sym('none'))),
      effectsNode({ justify: ['left', 'top'] }),
      list('uuid', newUuid()),
    );
    return this.ed.addTop(n, SCH_ITEM_ORDER, SCH_TAIL);
  }

  // ───────────── 圖形（Place → Draw Lines／Rectangles／Circles／Arcs／Bezier、Images、Tables） ─────────────

  private addGraphic(n: SList): SList {
    return this.ed.addTop(n, SCH_ITEM_ORDER, SCH_TAIL);
  }

  /** 圖形線（KiCad 的 Draw Lines：每一段是一個兩點的 `polyline`，與導線相同）。 */
  addLine(a: Vec2, b: Vec2): SList {
    return this.addGraphic(list('polyline', list('pts', xy(a), xy(b)), strokeNode(0), list('uuid', newUuid())));
  }

  /** Draw Lines 的一串點：與導線相同以直角連接，每段一個 `polyline`。 */
  addLinePath(points: readonly Vec2[], opts: { horizontalFirst?: boolean; ortho?: boolean } = {}): SList[] {
    return this.tx('add lines', () => {
      const pts = orthoPath(points, opts.horizontalFirst ?? true, opts.ortho ?? true);
      const out: SList[] = [];
      for (let i = 1; i < pts.length; i++) if (pts[i - 1]!.x !== pts[i]!.x || pts[i - 1]!.y !== pts[i]!.y) out.push(this.addLine(pts[i - 1]!, pts[i]!));
      return out;
    });
  }

  /**
   * 規則區域（Place → Draw Rule Areas）：`(rule_area 屬性 (polyline (pts …) (stroke (width 0) (type dash)) (fill (type none)) (uuid …)))`，
   * 欄位與順序照 KiCad 10.0.8 存出的檔案。點依直角／自由連接後去掉重複與結尾回到起點的點；少於 3 點回傳 undefined。
   */
  addRuleArea(points: readonly Vec2[], opts: { ortho?: boolean } = {}): SList | undefined {
    let pts = orthoPath(points, true, opts.ortho ?? false).filter((p, i, a) => i === 0 || p.x !== a[i - 1]!.x || p.y !== a[i - 1]!.y);
    while (pts.length > 1 && pts[0]!.x === pts[pts.length - 1]!.x && pts[0]!.y === pts[pts.length - 1]!.y) pts = pts.slice(0, -1);
    if (pts.length < 3) return undefined;
    const poly = list('polyline', list('pts', ...pts.map(xy)), list('stroke', list('width', 0), list('type', sym('dash'))), fillNone(), list('uuid', newUuid()));
    return this.addGraphic(list('rule_area', list('exclude_from_sim', yesNo(false)), list('in_bom', yesNo(true)), list('on_board', yesNo(true)), list('dnp', yesNo(false)), poly));
  }

  addRectangle(a: Vec2, b: Vec2): SList {
    return this.addGraphic(list('rectangle', list('start', round6(a.x), round6(a.y)), list('end', round6(b.x), round6(b.y)), strokeNode(0), fillNone(), list('uuid', newUuid())));
  }

  addCircle(center: Vec2, radius: number): SList {
    return this.addGraphic(list('circle', list('center', round6(center.x), round6(center.y)), list('radius', round6(radius)), strokeNode(0), fillNone(), list('uuid', newUuid())));
  }

  addArc(start: Vec2, mid: Vec2, end: Vec2): SList {
    return this.addGraphic(list('arc', list('start', round6(start.x), round6(start.y)), list('mid', round6(mid.x), round6(mid.y)), list('end', round6(end.x), round6(end.y)), strokeNode(0), fillNone(), list('uuid', newUuid())));
  }

  addBezier(pts: readonly [Vec2, Vec2, Vec2, Vec2]): SList {
    return this.addGraphic(list('bezier', list('pts', ...pts.map(xy)), strokeNode(0), fillNone(), list('uuid', newUuid())));
  }

  /** 點陣圖（KiCad 的 `image`：base64 PNG，每 76 字元一段，與 KiCad 存檔相同）。 */
  addImage(at: Vec2, base64Png: string, scale = 1): SList {
    const chunks: string[] = [];
    for (let i = 0; i < base64Png.length; i += 76) chunks.push(base64Png.slice(i, i + 76));
    return this.addGraphic(list('image', list('at', round6(at.x), round6(at.y)), ...(scale !== 1 ? [list('scale', round6(scale))] : []), list('uuid', newUuid()), list('data', ...chunks)));
  }

  /**
   * 修改點陣圖：位置（中心）、縮放（1 時不寫 `scale`，與 KiCad 相同）、圖檔內容（base64，每 76 字元一段）。一個復原步驟。
   * 縮放以中心為準，`at` 不變。
   */
  setImage(node: SList, o: { at?: Vec2; scale?: number; data?: string }): void {
    this.ed.edit('edit image', node, () => {
      if (o.at) node.set('at', [round6(o.at.x), round6(o.at.y)], []);
      if (o.scale !== undefined) {
        if (o.scale === 1) node.removeChild('scale');
        else node.set('scale', [round6(o.scale)], ['at']);
      }
      if (o.data !== undefined) {
        const chunks: string[] = [];
        for (let i = 0; i < o.data.length; i += 76) chunks.push(o.data.slice(i, i + 76));
        node.set('data', chunks, ['at', 'scale', 'uuid']);
      }
    });
  }

  /** 表格（KiCad 9 起的 `table`）：左上角、欄寬、列高；每格是一個 `table_cell`。 */
  addTable(at: Vec2, colWidths: readonly number[], rowHeights: readonly number[]): SList {
    const cells: SList[] = [];
    let y = at.y;
    for (const h of rowHeights) {
      let x = at.x;
      for (const w of colWidths) {
        cells.push(
          list(
            'table_cell',
            '',
            list('exclude_from_sim', yesNo(false)),
            list('at', round6(x), round6(y), 0),
            list('size', round6(w), round6(h)),
            list('margins', 0.9525, 0.9525, 0.9525, 0.9525),
            list('span', 1, 1),
            fillNone(),
            effectsNode({ justify: ['left', 'top'] }),
            list('uuid', newUuid()),
          ),
        );
        x += w;
      }
      y += h;
    }
    return this.addGraphic(
      list(
        'table',
        list('column_count', colWidths.length),
        list('border', list('external', yesNo(true)), list('header', yesNo(true)), strokeNode(0, 'solid')),
        list('separators', list('rows', yesNo(true)), list('cols', yesNo(true)), strokeNode(0, 'solid')),
        list('column_widths', ...colWidths.map(round6)),
        list('row_heights', ...rowHeights.map(round6)),
        list('uuid', newUuid()),
        list('cells', ...cells),
      ),
    );
  }

  // ───────────── 階層圖紙 ─────────────

  /** 建立圖紙；`createChild` 為 true 時同時回傳一個空白的子圖文件（由呼叫端負責存檔）。 */
  addSheet(o: { name: string; file: string; at: Vec2; size?: Vec2; createChild?: boolean; border?: [number, number, number, number]; background?: [number, number, number, number] }): { node: SList; child?: SchematicDoc } {
    const size = o.size ?? { x: 25.4, y: 12.7 };
    const page = String(1 + Math.max(1, ...this.doc.sheets().flatMap((s) => s.instances.map((i) => Number(i.page) || 1))));
    const node = this.viaDoc(() => this.doc.addSheet({ at: { x: snap(o.at.x), y: snap(o.at.y) }, size, name: o.name, file: o.file, project: this.projectName, path: this.instancePath, page, border: o.border, background: o.background }), 'add sheet');
    return { node, child: o.createChild ? SchematicDoc.create({ uuid: newUuid() }) : undefined };
  }

  /** 在圖紙邊緣加一支階層腳位；`side` 預設左側，位置接在該側既有腳位之後（間距 2.54）。 */
  addSheetPin(sheet: SList, name: string, shape: LabelShape = 'bidirectional', side: 'left' | 'right' | 'top' | 'bottom' = 'left'): SList {
    const at = getAt(sheet);
    const sz = sheet.child('size');
    const w = sz?.argNum(0) ?? 25.4;
    const h = sz?.argNum(1) ?? 12.7;
    const angle = { left: 180, right: 0, top: 90, bottom: 270 }[side];
    const same = sheet.children('pin').filter((p) => getAt(p).angle === angle).length;
    const step = 2.54 * (same + 1);
    const pos = side === 'left' ? { x: at.x, y: at.y + step } : side === 'right' ? { x: at.x + w, y: at.y + step } : side === 'top' ? { x: at.x + step, y: at.y } : { x: at.x + step, y: at.y + h };
    let pin!: SList;
    this.ed.edit('add sheet pin', sheet, () => {
      pin = this.doc.addSheetPin(sheet, name, shape, pos, angle);
    });
    return pin;
  }

  removeSheetPin(sheet: SList, pin: SList): void {
    this.ed.remove(pin, sheet, 'remove sheet pin');
  }

  // ───────────── bus 別名 ─────────────

  /** `(bus_alias "名稱" (members …))`；已存在則覆蓋成員。 */
  setBusAlias(name: string, members: readonly string[]): SList {
    const ex = this.doc.children('bus_alias').find((a) => a.argText(0) === name);
    const mk = (): SList => list('bus_alias', name, list('members', ...members));
    if (ex) {
      this.ed.edit('edit bus alias', ex, () => {
        ex.items.splice(1, ex.items.length - 1, name, list('members', ...members));
      });
      return ex;
    }
    const n = mk();
    const items = this.doc.root.items;
    let at = items.findIndex((x) => x instanceof SList && x.head === 'lib_symbols');
    at = at >= 0 ? at + 1 : items.length;
    while (items[at] instanceof SList && (items[at] as SList).head === 'bus_alias') at++;
    return this.ed.insert(n, this.doc.root, at, 'add bus alias');
  }

  removeBusAlias(name: string): boolean {
    const ex = this.doc.children('bus_alias').find((a) => a.argText(0) === name);
    if (!ex) return false;
    this.ed.remove(ex, this.doc.root, 'remove bus alias');
    return true;
  }

  // ───────────── 右鍵選單的編輯（KiCad 的 Attributes、Change To、Break、Align Items to Grid、Duplicate、剪貼簿）─────────────

  /** 設定符號／圖紙的屬性（KiCad 的 Edit → Attributes）；節點沒有該欄位時依 KiCad 的欄位順序插入。 */
  setAttribute(nodes: SList[], attr: SchAttribute, on: boolean): void {
    const { field, invert } = ATTRIBUTES[attr];
    const targets = nodes.filter((n) => attributeApplies(n, attr));
    if (targets.length === 0) return;
    this.ed.edit(`set ${attr}`, targets, () => {
      for (const n of targets) n.set(field, [yesNo(invert ? !on : on)], ATTRIBUTE_ORDER.slice(0, ATTRIBUTE_ORDER.indexOf(field)));
    });
  }

  /** 符號的外形（1：Standard，2：Alternate／De Morgan）。舊檔的 `(convert …)` 就地修改。 */
  setBodyStyle(node: SList, style: number): void {
    this.ed.edit('set body style', node, () => {
      if (node.child('convert') && !node.child('body_style')) node.set('convert', [style]);
      else node.set('body_style', [style], ['lib_id', 'at', 'mirror', 'unit']);
    });
  }

  /** 圖紙在這張圖紙實例下的頁碼（`(instances (project … (path … (page …))))`）。 */
  setSheetPage(sheet: SList, page: string): void {
    this.ed.edit('set page number', sheet, () => {
      const paths = sheet.child('instances')?.children('project').flatMap((p) => p.children('path')) ?? [];
      const pa = paths.find((p) => p.argText(0) === this.instancePath) ?? paths[0];
      if (pa) pa.set('page', [page]);
      else sheet.set('instances', [list('project', this.projectName, list('path', this.instancePath, list('page', page)))], ['property', 'pin']);
    });
  }

  /**
   * 換成另一種標籤或文字（KiCad 的 Change To）：保留文字、位置與角度；全域／階層標籤之間保留形狀。回傳新節點。
   * 方向標籤（`netclass_flag`）沒有文字，換成其他種類時用空字串。
   */
  changeLabelKind(node: SList, to: LabelOrText): SList {
    const at = getAt(node);
    const text = node.head === 'netclass_flag' ? (node.argText(0) ?? '') : (node.argText(0) ?? '');
    const raw = node.text('shape');
    const shape = raw && ['input', 'output', 'bidirectional', 'tri_state', 'passive'].includes(raw) ? (raw as LabelShape) : undefined;
    return this.tx('change type', () => {
      const n = to === 'text' ? this.addText(text, at, { angle: at.angle }) : this.addLabel({ kind: to, text, at, angle: at.angle, shape });
      this.ed.remove(node, this.doc.root, 'delete');
      return n;
    });
  }

  /**
   * 在 `at` 把導線（或匯流排）斷成兩段（KiCad 的 Break）：`at` 先投影到線上，水平／垂直線再吸附格點。
   * 斷點落在端點上時不動作，回傳 undefined；否則回傳新的後半段。
   */
  breakWire(wire: SList, at: Vec2, grid = GRID): SList | undefined {
    const pts = readPts(wire.child('pts'));
    if (pts.length !== 2) return undefined;
    const [a, b] = pts as [Vec2, Vec2];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return undefined;
    const t = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / l2));
    let p = { x: a.x + t * dx, y: a.y + t * dy };
    if (dx === 0) p = { x: a.x, y: snap(p.y, grid) };
    else if (dy === 0) p = { x: snap(p.x, grid), y: a.y };
    p = { x: round6(p.x), y: round6(p.y) };
    const inside = (Math.min(a.x, b.x) <= p.x && p.x <= Math.max(a.x, b.x) && Math.min(a.y, b.y) <= p.y && p.y <= Math.max(a.y, b.y));
    if (!inside || key(p) === key(a) || key(p) === key(b)) return undefined;
    return this.tx('break wire', () => {
      const rest = this.addCopy(wire);
      setPts(this.ed, wire, [a, p]);
      setPts(this.ed, rest, [p, b]);
      return rest;
    });
  }

  /** 把物件吸附到格點（KiCad 的 Align Items to Grid）：有 `at` 的物件移動錨點；導線、匯流排、線段的每個端點各自吸附。 */
  alignToGrid(nodes: SList[], grid = GRID): void {
    this.tx('align to grid', () => {
      for (const n of nodes) {
        const pn = n.child('pts');
        if (pn && !n.child('at')) {
          const pts = readPts(pn);
          const next = pts.map((q) => ({ x: round6(snap(q.x, grid)), y: round6(snap(q.y, grid)) }));
          if (next.some((q, i) => key(q) !== key(pts[i]!))) setPts(this.ed, n, next);
          continue;
        }
        if (!n.child('at')) continue;
        const at = getAt(n);
        const dx = round6(snap(at.x, grid) - at.x);
        const dy = round6(snap(at.y, grid) - at.y);
        if (dx !== 0 || dy !== 0) this.move([n], dx, dy);
      }
    });
  }

  /** 複製物件（新的 uuid，放在原位）；已編號的符號改用本圖紙下一個可用編號。回傳複本。 */
  duplicate(nodes: SList[]): SList[] {
    return this.tx('duplicate', () => nodes.map((n) => this.renumbered(this.addCopy(n))));
  }

  /**
   * 剪貼簿文字（與 KiCad 相同的格式：先 `(lib_symbols …)`，再逐一列出物件），可貼回 KiCad。
   * 只放頂層物件；用到的庫符號一併放入。
   */
  copyText(all: SList[]): string {
    const top = new Set<unknown>(this.doc.root.items);
    const nodes = all.filter((n) => top.has(n));
    const libs = new Map<string, SList>();
    for (const n of nodes) {
      if (n.head !== 'symbol') continue;
      const name = n.text('lib_name') ?? n.text('lib_id') ?? '';
      const def = this.doc.libSymbolNode(name);
      if (def) libs.set(name, def);
    }
    const parts: string[] = [];
    if (libs.size > 0) parts.push(serializeNode(list('lib_symbols', ...[...libs.values()].map((d) => d.clone()))));
    for (const n of nodes) parts.push(serializeNode(n));
    return parts.join('\n') + '\n';
  }

  /**
   * 貼上 `copyText`（或 KiCad）的剪貼簿文字：嵌入缺少的庫符號，物件換新 uuid、符號改成這張圖紙的實例，
   * 與既有編號衝突的符號重新編號。`accept` 可排除不接受的物件（例如引用不存在檔案的圖紙）。回傳貼上的物件；
   * 不是剪貼簿格式時丟出錯誤。
   */
  pasteText(text: string, accept: (n: SList) => boolean = () => true, mode: PasteMode = 'unique'): SList[] {
    let root: SList;
    try {
      root = parse(`(clipboard\n${text}\n)`);
    } catch {
      throw new Error('剪貼簿內容不是 KiCad 原理圖物件');
    }
    const order = new Set<string>(SCH_ITEM_ORDER);
    const items = root.lists().filter((n) => order.has(n.head) && n.head !== 'group' && accept(n));
    if (items.length === 0) throw new Error('剪貼簿中沒有可貼上的原理圖物件');
    return this.tx('paste', () => {
      for (const def of root.child('lib_symbols')?.children('symbol') ?? []) this.embedLibSymbol(def.argText(0) ?? '', def);
      return items.map((n) => {
        const c = this.addCopy(n);
        if (c.head === 'symbol') {
          const ref = c.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1) ?? '';
          this.ed.edit('paste instance', c, () => {
            c.set('instances', [list('project', this.projectName, list('path', this.instancePath, list('reference', ref), list('unit', c.num('unit', 1))))], ['property', 'pin']);
          });
          if (mode === 'keep') return c;
          if (mode === 'clear') {
            if (ref && !ref.endsWith('?')) this.setField(c, 'Reference', `${ref.replace(/\d+$/, '').replace(/\?$/, '')}?`);
            return c;
          }
          return this.renumbered(c);
        }
        return c;
      });
    });
  }

  /**
   * Save Selection as Design Block 寫出的 .kicad_sch（rec-sdb1 blk1、blk2）：這張圖的表頭（`uuid` 換新的）、paper 與
   * title_block，選到的符號用到的庫符號，再是選到的頂層物件——uuid、欄位與實例路徑全部照舊、照檔案裡的順序；沒有
   * `sheet_instances` 與 `embedded_fonts`，選到的群組本身也不寫（blk2：選了群組 blk1 存出的檔和 blk1 只差表頭的 uuid）。
   * 推定：只放選到的符號用到的庫符號（錄到的選取都含全部的符號）。
   */
  selectionBlockText(items: readonly SList[]): string {
    const want = new Set(items.filter((n) => n.head !== 'group'));
    const used = new Set<string>();
    for (const n of want) if (n.head === 'symbol') used.add(n.text('lib_name') ?? n.text('lib_id') ?? '');
    const order = new Set<string>(SCH_ITEM_ORDER);
    const out = list('kicad_sch');
    for (const x of this.doc.root.items.slice(1)) {
      if (!(x instanceof SList)) continue;
      if (x.head === 'uuid') out.items.push(list('uuid', newUuid()));
      else if (x.head === 'lib_symbols') out.items.push(list('lib_symbols', ...x.children('symbol').filter((d) => used.has(d.argText(0) ?? '')).map((d) => d.clone())));
      else if (order.has(x.head)) {
        if (want.has(x)) out.items.push(x.clone());
      } else if (!SCH_TAIL.includes(x.head)) out.items.push(x.clone());
    }
    return serializeNode(out) + '\n';
  }

  /**
   * 放置設計區塊（Place Design Block；rec-sdb1 place／placeall／placenogrp／placekeep、rec-sdb2 single／repeat／
   * conflict／conflictkeep）：區塊的庫符號嵌入這張圖，物件的複本加進來——uuid 照區塊（這張圖已有同樣 uuid 的頂層物件
   * 時只換那個物件的 uuid，rec-sdb2 repeat）。符號的實例：區塊裡別的專案的路徑照留（`(project "src" …)`），這張圖的路徑加在目前專案底下
   * （instancesHere）。沒勾 `keepAnnotations` 時放下的符號依 X、再依 Y 重新編號成這張圖還沒用的最小號碼（rec-sdb2
   * conflict：圖上已有 R1，區塊的 R1、R2 變成 R2、R3；single：空圖上 R2 變成 R1），勾了就照區塊的編號（可能重複）。
   * `group` 時（Place as group，一個物件也算）再包一個群組：名稱是區塊名稱（圖上已有同名的群組時加 1、2…）、
   * `(lib_id "庫:區塊")`、成員是頂層物件。回傳加入的物件與群組。
   */
  placeBlock(text: string, o: { keepAnnotations: boolean; group?: { name: string; libId: string } }): { nodes: SList[]; group?: SList } {
    let root: SList;
    try {
      root = parse(text);
    } catch {
      throw new Error('設計區塊的原理圖讀不出來');
    }
    const order = new Set<string>(SCH_ITEM_ORDER);
    const src = root.lists().filter((n) => order.has(n.head));
    const used = new Set(this.doc.root.lists().map((n) => n.text('uuid') ?? ''));
    return this.tx('place design block', () => {
      for (const def of root.child('lib_symbols')?.children('symbol') ?? []) this.embedLibSymbol(def.argText(0) ?? '', def);
      const map = new Map<string, string>();
      // 只換頂層物件的 uuid：腳位等子項目的 uuid 照區塊，第二份也一樣（rec-sdb2 repeat：R2 的 uuid 換新，pin 的沒換）
      const clones = src.map((n) => {
        const c = n.clone();
        const old = c.text('uuid');
        if (old && used.has(old)) {
          renewUuid(c);
          map.set(old, c.text('uuid') ?? old);
        }
        return c;
      });
      const refs = new Map<SList, string>();
      for (const c of clones) if (c.head === 'symbol') refs.set(c, c.child('instances')?.children('project')[0]?.children('path')[0]?.text('reference') ?? c.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1) ?? '');
      if (!o.keepAnnotations) this.reannotate(refs);
      for (const [c, ref] of refs) {
        // 只改 Reference 欄位與這張圖的實例；別的專案的路徑留著原來的編號（rec-sdb2 conflict：src 的路徑仍是 R1）
        c.set('instances', this.instancesHere(c, this.instancePath, ref), ['property', 'pin']);
        const field = c.children('property').find((p) => p.argText(0) === 'Reference');
        if (field) field.items[2] = ref;
      }
      const nodes = clones.map((c) => this.ed.addTop(c, SCH_ITEM_ORDER, SCH_TAIL));
      for (const g of nodes) if (g.head === 'group') setGroupMembers(g, groupMembers(g).map((u) => map.get(u) ?? u));
      const inGroup = new Set(nodes.filter((n) => n.head === 'group').flatMap((g) => groupMembers(g)));
      const top = nodes.filter((n) => !inGroup.has(n.text('uuid') ?? ''));
      // 只有一個物件也包成群組（rec-sdb2 single：blk3 只有 R2，放下後 `(group "blk3" … (members "<R2>"))`）
      if (!o.group || top.length === 0) return { nodes };
      // 圖上已有同名的群組時名稱後面加 1、2…（rec-sdb2 repeat：第二份 blk3 的群組叫 blk31）
      const names = new Set(this.doc.root.children('group').map((x) => x.argText(0) ?? ''));
      let name = o.group.name;
      for (let i = 1; names.has(name); i++) name = `${o.group.name}${i}`;
      const g = makeGroup(top.map((n) => n.text('uuid') ?? ''), name);
      setGroupLibId(g, o.group.libId);
      return { nodes, group: this.ed.addTop(g, SCH_ITEM_ORDER, SCH_TAIL) };
    });
  }

  /**
   * 放進這張圖的符號的 instances（rec-sdb1 place、rec-sdb2 conflict）：根圖 uuid 和這個專案相同的路徑歸到目前專案，
   * 其他專案的路徑照留；`path` 的那一條換成 `ref`（沒有就加在最後）。
   */
  instancesHere(sym: SList, path: string, ref: string): SList[] {
    const root = this.instancePath.split('/').filter(Boolean)[0] ?? '';
    const projects: [string, SList[]][] = [];
    const add = (project: string, p: SList): void => {
      let g = projects.find((x) => x[0] === project);
      if (!g) projects.push((g = [project, []]));
      g[1].push(p);
    };
    for (const pr of sym.child('instances')?.children('project') ?? [])
      for (const pa of pr.children('path')) {
        const at = pa.argText(0) ?? '';
        if (at === path) continue;
        add(at.split('/').filter(Boolean)[0] === root ? this.projectName : (pr.argText(0) ?? ''), pa.clone());
      }
    add(this.projectName, list('path', path, list('reference', ref), list('unit', sym.num('unit', 1))));
    return projects.map(([project, paths]) => list('project', project, ...paths));
  }

  /** 放下的符號重新編號：依 X、再依 Y，給這張圖還沒用的最小號碼；同一個編號的多個單元拿同一個新編號。 */
  private reannotate(refs: Map<SList, string>): void {
    const used = new Map<string, Set<number>>();
    const split = (r: string): [string, number] | undefined => {
      const m = /^(.*\D)(\d+)$/.exec(r);
      return m ? [m[1]!, Number(m[2])] : undefined;
    };
    for (const s of this.doc.symbols()) {
      const sp = split(s.instances.find((i) => i.path === this.instancePath)?.reference ?? s.properties.get('Reference') ?? '');
      if (sp) (used.get(sp[0]) ?? used.set(sp[0], new Set()).get(sp[0])!).add(sp[1]);
    }
    const pos = (n: SList): Vec2 => getAt(n);
    const sorted = [...refs.keys()].sort((a, b) => pos(a).x - pos(b).x || pos(a).y - pos(b).y);
    const renamed = new Map<string, string>();
    for (const c of sorted) {
      const old = refs.get(c)!;
      const sp = split(old);
      if (!sp) continue;
      let next = renamed.get(old);
      if (!next) {
        const set = used.get(sp[0]) ?? used.set(sp[0], new Set()).get(sp[0])!;
        let n = 1;
        while (set.has(n)) n++;
        set.add(n);
        next = `${sp[0]}${n}`;
        renamed.set(old, next);
      }
      refs.set(c, next);
    }
  }

  /**
   * Save Selection as Design Block 之後（rec-sdb1 blk1-src）：選到的頂層物件包成群組，名稱是區塊名稱、連結到區塊；
   * 選到的只是一個群組時不動它（blk2-src：選了已連結 blk1 的群組存成 blk2，群組照舊）。回傳群組（沒有建立時 undefined）。
   */
  linkSelectionToBlock(items: readonly SList[], name: string, libId: string): SList | undefined {
    const groups = items.filter((n) => n.head === 'group');
    const rest = items.filter((n) => n.head !== 'group');
    if (rest.length === 0 && groups.length <= 1) return undefined;
    const inGroup = new Set(groups.flatMap((g) => groupMembers(g)));
    const top = [...groups, ...rest.filter((n) => !inGroup.has(n.text('uuid') ?? ''))];
    const g = makeGroup(top.map((n) => n.text('uuid') ?? '').filter(Boolean), name);
    setGroupLibId(g, libId);
    return this.tx('link design block', () => this.ed.addTop(g, SCH_ITEM_ORDER, SCH_TAIL));
  }

  /** Grouping › Group Items：選到的頂層物件包成一個沒有名稱的群組（推定同 PCB）。少於兩個物件時不動。 */
  group(items: readonly SList[]): SList | undefined {
    const ids = items.map((n) => n.text('uuid') ?? '').filter(Boolean);
    if (ids.length < 2) return undefined;
    return this.tx('group', () => this.ed.addTop(makeGroup(ids), SCH_ITEM_ORDER, SCH_TAIL));
  }

  /** Grouping › Ungroup Items：拿掉群組本身，成員（含子群組）留在圖上。 */
  ungroup(groups: readonly SList[]): void {
    if (groups.length > 0) this.ed.remove([...groups], this.doc.root, 'ungroup');
  }

  /** 加入節點的複本（新的 uuid），放在文件的標準位置。 */
  private addCopy(node: SList): SList {
    const c = node.clone();
    const stack: SList[] = [c];
    while (stack.length > 0) {
      const l = stack.pop()!;
      if (l.compactXY) continue;
      if (l.child('uuid')) renewUuid(l);
      for (const x of l.lists()) if (x.head !== 'effects' && x.head !== 'stroke') stack.push(x);
    }
    return this.ed.addTop(c, SCH_ITEM_ORDER, SCH_TAIL);
  }

  /** 符號的編號與本圖紙其他符號衝突時改用下一個可用編號（未編號的 `R?` 不動）。 */
  private renumbered(node: SList): SList {
    if (node.head !== 'symbol') return node;
    const inst = this.doc.symbols().find((s) => s.node === node);
    const ref = inst?.instances.find((i) => i.path === this.instancePath)?.reference ?? inst?.properties.get('Reference') ?? '';
    if (!ref || ref.endsWith('?')) return node;
    const clash = this.doc.symbols().some((s) => s.node !== node && (s.instances.find((i) => i.path === this.instancePath)?.reference ?? s.properties.get('Reference')) === ref);
    if (clash) this.setField(node, 'Reference', this.nextReference(ref.replace(/\d+$/, '')));
    return node;
  }
}

/** Paste Special 的位號處理：unique＝重複的換成新的編號（一般貼上）、keep＝原樣保留（可能重複）、clear＝全部清成 `R?`。 */
export type PasteMode = 'unique' | 'keep' | 'clear';

/** KiCad 的 Edit → Attributes。 */
export type SchAttribute = 'excludeFromSim' | 'excludeFromBom' | 'excludeFromBoard' | 'excludeFromPosFiles' | 'dnp';

/** 屬性 → 節點欄位；`invert`：欄位為 no 時屬性成立（例如 in_bom no＝Exclude from BOM）。 */
const ATTRIBUTES: Record<SchAttribute, { field: string; invert: boolean; fallback: boolean }> = {
  excludeFromSim: { field: 'exclude_from_sim', invert: false, fallback: false },
  excludeFromBom: { field: 'in_bom', invert: true, fallback: true },
  excludeFromBoard: { field: 'on_board', invert: true, fallback: true },
  excludeFromPosFiles: { field: 'in_pos_files', invert: true, fallback: true },
  dnp: { field: 'dnp', invert: false, fallback: false },
};

/** 符號與圖紙的屬性欄位在 KiCad 檔案中的順序（新增欄位時插在前一個欄位之後）。 */
const ATTRIBUTE_ORDER = ['lib_id', 'at', 'mirror', 'size', 'unit', 'body_style', 'convert', 'exclude_from_sim', 'in_bom', 'on_board', 'in_pos_files', 'dnp'];

/** 屬性適用的物件：符號全部；圖紙與規則區域沒有 Exclude from Position Files。 */
/**
 * 放置設計區塊時游標抓的點（rec-sdb1 place、rec-sdb2 single／repeat／conflict）：最左、同 x 時最上的連接點——
 * 符號的腳位端點、導線端點、其他物件的位置（推定：錄到的都是電阻的第 1 腳）。
 */
export function blockAnchor(doc: SchematicDoc, nodes: readonly SList[]): Vec2 | undefined {
  const pts: Vec2[] = [];
  for (const n of nodes) {
    if (n.head === 'symbol') pts.push(...symbolPinPositions(doc, n).map((p) => p.at));
    else if (n.head === 'wire' || n.head === 'bus' || n.head === 'polyline') pts.push(...readPts(n.child('pts')));
    else if (n.has('at')) {
      const a = getAt(n);
      pts.push({ x: a.x, y: a.y });
    }
  }
  if (pts.length === 0) return undefined;
  return pts.reduce((a, b) => (b.x < a.x - 1e-6 || (Math.abs(b.x - a.x) <= 1e-6 && b.y < a.y) ? b : a));
}

/**
 * Place as sheet 的子圖（rec-sdb1 sheet-child-blk2）：區塊檔原樣（標頭 uuid 照區塊），符號實例照 instancesHere
 * 歸到這個專案，再加一條這張子圖實例的路徑（`<父圖路徑>/<圖紙 uuid>`），編號照區塊的第一條路徑（不重新編號，推定）。
 */
export function blockSheetDoc(text: string, project: string, path: string): SchematicDoc {
  const doc = SchematicDoc.parse(text);
  const ed = new SchEditor(doc, { projectName: project, instancePath: `/${path.split('/').filter(Boolean)[0] ?? ''}` });
  for (const sym of doc.root.children('symbol')) {
    const first = sym.child('instances')?.children('project')[0]?.children('path')[0];
    const ref = first?.text('reference') ?? sym.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1) ?? '';
    sym.set('instances', ed.instancesHere(sym, path, ref), ['property', 'pin']);
  }
  return doc;
}

export function attributeApplies(node: SList, attr: SchAttribute): boolean {
  return node.head === 'symbol' || ((node.head === 'sheet' || node.head === 'rule_area') && attr !== 'excludeFromPosFiles');
}

/** 節點的屬性是否成立（沒有欄位時用 KiCad 的預設）。 */
export function attributeOn(node: SList, attr: SchAttribute): boolean {
  const { field, invert, fallback } = ATTRIBUTES[attr];
  const v = node.flag(field, fallback);
  return invert ? !v : v;
}

/** `changeLabelKind` 的目標種類。 */
export type LabelOrText = 'local' | 'global' | 'hierarchical' | 'directive' | 'text';

function setPts(ed: EdaEditor, node: SList, pts: readonly Vec2[]): void {
  ed.edit('edit points', node, () => {
    const pn = node.child('pts')!;
    pn.items.splice(1, pn.items.length - 1, ...pts.map((p) => list('xy', round6(p.x), round6(p.y))));
  });
}

function pinPoints(doc: SchematicDoc, symNode: SList): Vec2[] {
  return symbolPinPositions(doc, symNode).map((p) => p.at);
}

/** 半格：KiCad 的 `GetNearestHalfGridPosition`（預設格點 50 mil 的一半）。 */
const HALF_GRID = GRID / 2;
const halfSnap = (v: number): number => round6(Math.round(v / HALF_GRID) * HALF_GRID);

/** 沒有 `at` 的圖形物件（單一物件旋轉／鏡射的樞紐不是 `at`）。 */
const SHAPE_TYPES = new Set(['rectangle', 'circle', 'arc', 'bezier', 'polyline', 'rule_area', 'wire', 'bus']);

/** 圖形物件上的點（折線、規則區域的多邊形、導線／匯流排）。 */
function shapePts(n: SList): Vec2[] {
  const poly = n.head === 'rule_area' ? n.child('polyline') : n;
  const pts = poly?.child('pts');
  return pts ? readPts(pts) : [];
}

/** 兩點的折線、導線、匯流排在 KiCad 都是 `SCH_LINE`。 */
const isLineItem = (n: SList): boolean => n.head === 'wire' || n.head === 'bus' || (n.head === 'polyline' && shapePts(n).length === 2);

/** 圖形物件的外框（不含線寬）；不是圖形物件時回傳 undefined。 */
function shapeBox(n: SList): { minX: number; minY: number; maxX: number; maxY: number } | undefined {
  const box = (pts: Vec2[]): { minX: number; minY: number; maxX: number; maxY: number } | undefined =>
    pts.length === 0 ? undefined : { minX: Math.min(...pts.map((p) => p.x)), minY: Math.min(...pts.map((p) => p.y)), maxX: Math.max(...pts.map((p) => p.x)), maxY: Math.max(...pts.map((p) => p.y)) };
  const pt = (name: string): Vec2 | undefined => {
    const c = n.child(name);
    return c ? { x: Number(c.items[1]), y: Number(c.items[2]) } : undefined;
  };
  switch (n.head) {
    case 'wire':
    case 'bus':
    case 'polyline':
    case 'rule_area':
      return box(shapePts(n));
    case 'rectangle': {
      const a = pt('start');
      const b = pt('end');
      return a && b ? box([a, b]) : undefined;
    }
    case 'circle': {
      const c = pt('center');
      const r = Number(n.child('radius')?.items[1] ?? 0);
      return c ? { minX: c.x - r, minY: c.y - r, maxX: c.x + r, maxY: c.y + r } : undefined;
    }
    case 'arc': {
      const a = pt('start');
      const m = pt('mid');
      const e = pt('end');
      if (!a || !m || !e) return undefined;
      const b = arcBBox({ start: a, mid: m, end: e });
      return { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
    }
    case 'bezier': {
      const pts = n.child('pts');
      return pts ? box(readPts(pts)) : undefined;
    }
    default:
      return undefined;
  }
}

/** 單一圖形物件的「位置」（KiCad `GetPosition()`）：導線＝起點、矩形＝start、多邊形＝第一點、圓與弧＝圓心。 */
function shapePosition(n: SList): Vec2 | undefined {
  const pt = (name: string): Vec2 | undefined => {
    const c = n.child(name);
    return c ? { x: Number(c.items[1]), y: Number(c.items[2]) } : undefined;
  };
  switch (n.head) {
    case 'wire':
    case 'bus':
    case 'polyline':
    case 'rule_area':
    case 'bezier':
      return n.head === 'bezier' ? readPts(n.child('pts') ?? list('pts'))[0] : shapePts(n)[0];
    case 'rectangle':
      return pt('start');
    case 'circle':
      return pt('center');
    case 'arc': {
      const a = pt('start');
      const m = pt('mid');
      const e = pt('end');
      return a && m && e ? arcGeometry({ start: a, mid: m, end: e }).center : undefined;
    }
    default:
      return undefined;
  }
}

/** 旋轉／鏡射的樞紐（見 `SchEditor.rotate`／`mirror`）。 */
function pivotOf(nodes: SList[], op: 'rotate' | 'mirror'): Vec2 {
  if (nodes.length === 1) {
    const n = nodes[0]!;
    if (SHAPE_TYPES.has(n.head)) {
      if (op === 'rotate') {
        if (isLineItem(n)) {
          const pts = shapePts(n);
          return { ...pts[pts.length - 1]! };
        }
        const b = shapeBox(n);
        if (b) return { x: halfSnap((b.minX + b.maxX) / 2), y: halfSnap((b.minY + b.maxY) / 2) };
      } else {
        const p = shapePosition(n);
        if (p) return { x: p.x, y: p.y };
      }
    } else {
      const a = getAt(n);
      return { x: a.x, y: a.y };
    }
  }
  return bboxCenter(nodes);
}

/** 多個物件的外框中心，對齊半格。 */
function bboxCenter(nodes: SList[]): Vec2 {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (p: Vec2): void => {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  };
  for (const n of nodes) {
    const b = shapeBox(n);
    if (b) {
      add({ x: b.minX, y: b.minY });
      add({ x: b.maxX, y: b.maxY });
    } else {
      const a = getAt(n);
      add({ x: a.x, y: a.y });
    }
  }
  return { x: halfSnap((minX + maxX) / 2), y: halfSnap((minY + maxY) / 2) };
}
