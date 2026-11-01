import { History } from '@webos/cmd';
import {
  EdaEditor,
  SCH_ITEM_ORDER,
  SchematicDoc,
  SList,
  buildSymbol,
  effectsNode,
  extractSymbol,
  getAt,
  list,
  newUuid,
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
export function orthoPath(points: readonly Vec2[], horizontalFirst = true): Vec2[] {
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
      if (o.libSymbol && !this.doc.libSymbolNode(o.libId)) {
        const copy = o.libSymbol.clone();
        copy.items[1] = o.libId;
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

  /** 旋轉（度，逆時針為正）；`center` 省略時繞各自的原點（單一符號就地旋轉），多個物件繞選取外框中心。 */
  rotate(nodes: SList[], deg = 90, center?: Vec2): void {
    const c = center ?? (nodes.length === 1 ? { ...getAt(nodes[0]!) } : bboxCenter(nodes));
    this.ed.rotate(nodes, deg, { x: c.x, y: c.y });
  }

  /** `axis` 'x'：上下翻轉（KiCad 的 mirror x）；'y'：左右翻轉。 */
  mirror(nodes: SList[], axis: 'x' | 'y', center?: Vec2): void {
    const c = center ?? (nodes.length === 1 ? { ...getAt(nodes[0]!) } : bboxCenter(nodes));
    if (axis === 'x') this.ed.mirrorVertical(nodes, c.y);
    else this.ed.mirrorHorizontal(nodes, c.x);
  }

  delete(nodes: SList[]): void {
    this.ed.remove(nodes, this.doc.root, 'delete');
  }

  // ───────────── 導線、bus、junction ─────────────

  addWire(a: Vec2, b: Vec2): SList {
    const w = this.viaDoc(() => this.doc.addWire({ x: round6(a.x), y: round6(a.y) }, { x: round6(b.x), y: round6(b.y) }), 'add wire');
    return w;
  }

  /** 以直角連接各點畫導線，之後自動補 junction（`autoJunction`）。回傳新增的導線節點。 */
  addWirePath(points: readonly Vec2[], opts: { horizontalFirst?: boolean; autoJunction?: boolean } = {}): SList[] {
    return this.tx('add wires', () => {
      const pts = orthoPath(points, opts.horizontalFirst ?? true);
      const out: SList[] = [];
      for (let i = 1; i < pts.length; i++) if (pts[i - 1]!.x !== pts[i]!.x || pts[i - 1]!.y !== pts[i]!.y) out.push(this.addWire(pts[i - 1]!, pts[i]!));
      if (opts.autoJunction ?? this.autoJunction) this.updateJunctions({ remove: false });
      return out;
    });
  }

  addBus(a: Vec2, b: Vec2): SList {
    return this.viaDoc(() => this.doc.addBus({ x: round6(a.x), y: round6(a.y) }, { x: round6(b.x), y: round6(b.y) }), 'add bus');
  }

  addBusPath(points: readonly Vec2[], opts: { horizontalFirst?: boolean } = {}): SList[] {
    return this.tx('add buses', () => {
      const pts = orthoPath(points, opts.horizontalFirst ?? true);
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

  // ───────────── 階層圖紙 ─────────────

  /** 建立圖紙；`createChild` 為 true 時同時回傳一個空白的子圖文件（由呼叫端負責存檔）。 */
  addSheet(o: { name: string; file: string; at: Vec2; size?: Vec2; createChild?: boolean }): { node: SList; child?: SchematicDoc } {
    const size = o.size ?? { x: 25.4, y: 12.7 };
    const page = String(1 + Math.max(1, ...this.doc.sheets().flatMap((s) => s.instances.map((i) => Number(i.page) || 1))));
    const node = this.viaDoc(() => this.doc.addSheet({ at: { x: snap(o.at.x), y: snap(o.at.y) }, size, name: o.name, file: o.file, project: this.projectName, path: this.instancePath, page }), 'add sheet');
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
}

function pinPoints(doc: SchematicDoc, symNode: SList): Vec2[] {
  return symbolPinPositions(doc, symNode).map((p) => p.at);
}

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
    const pts = n.child('pts');
    if (pts) readPts(pts).forEach(add);
    else {
      const a = getAt(n);
      add({ x: a.x, y: a.y });
    }
  }
  return { x: snap((minX + maxX) / 2), y: snap((minY + maxY) / 2) };
}
