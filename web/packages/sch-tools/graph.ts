import {
  SchematicDoc,
  TILDE_NAME_FORMAT_VERSION,
  escapeNet,
  expandBusMembers,
  extractSymbol,
  getAt,
  pinPosition,
  readPts,
  readSheet,
  readSymbolInstance,
  symbolItems,
  symbolTransform,
  unescapeLabel,
  unitLetters,
  type SList,
  type SymPin,
  type SymbolShape,
  type Vec2,
} from '@webos/eda-core';
import type { Design, SheetInst } from './design';
import { instanceRef } from './design';

export type ItemKind = 'wire' | 'bus' | 'pin' | 'label' | 'global' | 'hier' | 'directive' | 'sheetpin' | 'junction' | 'noconnect' | 'busentry';

/** 符號腳位在某個圖紙實例上的狀態。 */
export interface GPin {
  ref: string;
  unit: number;
  number: string;
  name: string;
  type: string;
  shape: string;
  hidden: boolean;
  alt?: string;
  libPin: SymPin;
  symbolNode: SList;
  libId: string;
  isPowerSymbol: boolean;
  /** 隱藏電源腳／電源符號隱含的全域（或區域）網路名稱。 */
  implicitNet?: string;
  implicitLocal?: boolean;
  /** 同一符號內有其他腳位同名。 */
  dupName: boolean;
  unitLabel: string;
  pinUuid?: string;
}

export interface GItem {
  id: number;
  kind: ItemKind;
  sheet: SheetInst;
  node: SList;
  uuid?: string;
  at: Vec2;
  /** wire／bus 的另一端。 */
  end?: Vec2;
  /** 標籤文字（已還原跳脫）。 */
  text?: string;
  pin?: GPin;
  /** 階層腳位所屬的 sheet uuid。 */
  sheetUuid?: string;
  /** bus entry：0 = `at`，1 = `at + size`。 */
  side?: 0 | 1;
  sub: number;
}

export interface Driver {
  priority: number;
  name: string;
  text: string;
  depth: number;
  item?: GItem;
}

/** 同一張圖紙內物理相連的一組物件（KiCad 的 connection subgraph）。 */
export interface SubGraph {
  id: number;
  sheet: SheetInst;
  items: GItem[];
  bus: boolean;
  /** 虛擬子圖：由 bus 成員、群組展開產生，沒有實體物件。 */
  virtual: boolean;
  drivers: Driver[];
  keys: Set<string>;
  net: number;
}

export interface GNet {
  id: number;
  subs: number[];
  pins: GItem[];
  labels: GItem[];
  drivers: Driver[];
  bus: boolean;
}

export interface SchGraph {
  design: Design;
  items: GItem[];
  subs: SubGraph[];
  nets: GNet[];
  /** 該圖紙實例的所有物件。 */
  bySheet: Map<number, GItem[]>;
  aliases: Map<string, string[]>;
}

const PRI = { PIN: 1, SHEET_PIN: 2, HIER_LABEL: 3, LOCAL_LABEL: 4, BUS_MEMBER: 4.5, POWER_PIN: 5, GLOBAL_LABEL: 6 } as const;

class UF {
  private p: Int32Array;
  constructor(n: number) {
    this.p = new Int32Array(n);
    for (let i = 0; i < n; i++) this.p[i] = i;
  }
  find(x: number): number {
    let r = x;
    while (this.p[r] !== r) r = this.p[r]!;
    while (this.p[x] !== r) {
      const n = this.p[x]!;
      this.p[x] = r;
      x = n;
    }
    return r;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.p[Math.max(ra, rb)] = Math.min(ra, rb);
  }
  grow(n: number): void {
    if (n <= this.p.length) return;
    const np = new Int32Array(n);
    np.set(this.p);
    for (let i = this.p.length; i < n; i++) np[i] = i;
    this.p = np;
  }
}

const q = (v: number, eps: number): number => Math.round(v / eps);
const keyOf = (x: number, y: number): string => `${x},${y}`;
const cmpName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export interface GraphOptions {
  epsilon?: number;
}

/** 建立整個設計的連通圖：子圖（物理相連）與 net（跨圖紙合併）。規則與 eda-core 的 `buildSchConnectivity` 相同（以 kicad-cli 驗證過）。 */
export function buildGraph(design: Design, opts: GraphOptions = {}): SchGraph {
  const eps = opts.epsilon ?? 1e-4;
  const insts = design.sheets;
  const aliases = new Map<string, string[]>();
  for (const inst of insts) for (const [k, v] of inst.doc.busAliases()) if (!aliases.has(k)) aliases.set(k, v);

  const items: GItem[] = [];
  const subs: SubGraph[] = [];
  const bySheet = new Map<number, GItem[]>();
  const keyToSubs = new Map<string, number[]>();
  const sheetPinLinks: { sub: number; name: string; childInstance: string }[] = [];
  const keyLinks: [number, number][] = [];

  const ensureKey = (k: string): number => {
    let a = keyToSubs.get(k);
    if (!a) {
      subs.push({ id: subs.length, sheet: insts[0]!, items: [], bus: false, virtual: true, drivers: [], keys: new Set([k]), net: -1 });
      keyToSubs.set(k, (a = [subs.length - 1]));
    }
    return a[0]!;
  };

  const atOf = (n: SList): Vec2 => {
    const a = getAt(n);
    return { x: a.x, y: a.y };
  };

  for (const inst of insts) analyze(inst);

  function analyze(inst: SheetInst): void {
    const doc = inst.doc;
    const local: GItem[] = [];
    bySheet.set(inst.index, local);
    const mk = (kind: ItemKind, node: SList, at: Vec2, extra: Partial<GItem> = {}): GItem => {
      const it: GItem = { id: items.length, kind, sheet: inst, node, uuid: node.text('uuid'), at, sub: -1, ...extra };
      items.push(it);
      local.push(it);
      return it;
    };
    const wireItems: GItem[] = [];
    const addSeg = (n: SList, bus: boolean): void => {
      const p = readPts(n.child('pts'));
      if (p.length >= 2) wireItems.push(mk(bus ? 'bus' : 'wire', n, p[0]!, { end: p[1]! }));
    };
    for (const w of doc.wires()) addSeg(w, false);
    for (const b of doc.buses()) addSeg(b, true);

    const shapeCache = new Map<string, SymbolShape | undefined>();
    const shapeOf = (name: string): SymbolShape | undefined => {
      if (!shapeCache.has(name)) {
        const n = doc.libSymbolNode(name);
        shapeCache.set(name, n ? extractSymbol(n) : undefined);
      }
      return shapeCache.get(name);
    };

    const tildeUnnamed = doc.version < TILDE_NAME_FORMAT_VERSION;
    const pointItems: GItem[] = [];
    for (const symNode of doc.symbolNodes()) {
      const sym = readSymbolInstance(symNode);
      const shape = shapeOf(sym.libName ?? sym.libId) ?? shapeOf(sym.libId);
      if (!shape) continue;
      const { ref, unit } = instanceRef(sym, inst);
      const isPower = shape.power !== 'none';
      const t = symbolTransform(sym.at, sym.angle, sym.mirror);
      const { pins } = symbolItems(shape, unit, sym.bodyStyle);
      for (const p of pins) {
        const at = pinPosition(p, t);
        const instPin = sym.pins.find((x) => x.number === p.number);
        const alt = instPin?.alternate ? p.alternates.find((a) => a.name === instPin.alternate) : undefined;
        const rawName = alt?.name ?? p.name;
        const name = tildeUnnamed && rawName === '~' ? '' : rawName;
        const ptype = alt?.type ?? p.type;
        const gp: GPin = {
          ref,
          unit,
          number: p.number,
          name,
          type: ptype,
          shape: alt?.shape ?? p.shape,
          hidden: p.hidden,
          alt: instPin?.alternate,
          libPin: p,
          symbolNode: symNode,
          libId: sym.libId,
          isPowerSymbol: isPower,
          dupName: pins.some((o) => o !== p && o.name === p.name),
          unitLabel: shape.unitCount > 1 ? unitLetters(unit) : '',
          pinUuid: instPin?.uuid,
        };
        if (ptype === 'power_in' && (isPower || p.hidden)) {
          gp.implicitNet = isPower ? (sym.properties.get('Value') ?? name) : name;
          gp.implicitLocal = isPower && shape.power === 'local';
        }
        pointItems.push(mk('pin', symNode, at, { uuid: instPin?.uuid, pin: gp }));
      }
    }
    for (const l of doc.labels()) pointItems.push(mk('label', l, atOf(l), { text: unescapeLabel(l.argText(0) ?? '') }));
    for (const l of doc.globalLabels()) pointItems.push(mk('global', l, atOf(l), { text: unescapeLabel(l.argText(0) ?? '') }));
    for (const l of doc.hierLabels()) pointItems.push(mk('hier', l, atOf(l), { text: unescapeLabel(l.argText(0) ?? '') }));
    for (const l of [...doc.children('directive_label'), ...doc.children('netclass_flag')]) mk('directive', l, atOf(l), { text: l.argText(0) ?? '' });
    for (const j of doc.junctions()) pointItems.push(mk('junction', j, atOf(j)));
    for (const j of doc.noConnects()) pointItems.push(mk('noconnect', j, atOf(j)));
    for (const sh of doc.sheetNodes().map(readSheet)) {
      for (const sp of sh.pins) pointItems.push(mk('sheetpin', sp.node, sp.at, { text: unescapeLabel(sp.name), sheetUuid: sh.uuid }));
    }
    for (const be of doc.busEntries()) {
      const a = atOf(be);
      const size = be.child('size');
      pointItems.push(mk('busentry', be, a, { side: 0 }));
      pointItems.push(mk('busentry', be, { x: a.x + (size?.argNum(0) ?? 0), y: a.y + (size?.argNum(1) ?? 0) }, { side: 1 }));
    }

    // 並查集：線段與點項目
    const uf = new UF(local.length);
    const idx = new Map<number, number>();
    local.forEach((it, i) => idx.set(it.id, i));
    const ix = (it: GItem): number => idx.get(it.id)!;
    const wireEnds = new Map<string, number>();
    const busEnds = new Map<string, number>();
    const addEnd = (map: Map<string, number>, p: Vec2, id: number): void => {
      const k = keyOf(q(p.x, eps), q(p.y, eps));
      const ex = map.get(k);
      if (ex === undefined) map.set(k, id);
      else uf.union(ex, id);
    };
    for (const w of wireItems) {
      const m = w.kind === 'bus' ? busEnds : wireEnds;
      addEnd(m, w.at, ix(w));
      addEnd(m, w.end!, ix(w));
    }
    const cell = 5.08;
    const grid = new Map<string, GItem[]>();
    for (const w of wireItems) {
      const x0 = Math.floor(Math.min(w.at.x, w.end!.x) / cell);
      const x1 = Math.floor(Math.max(w.at.x, w.end!.x) / cell);
      const y0 = Math.floor(Math.min(w.at.y, w.end!.y) / cell);
      const y1 = Math.floor(Math.max(w.at.y, w.end!.y) / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) continue;
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = cx + ':' + cy;
        let g = grid.get(k);
        if (!g) grid.set(k, (g = []));
        g.push(w);
      }
    }
    const onSegment = (p: Vec2, s: GItem): boolean => {
      const dx = s.end!.x - s.at.x;
      const dy = s.end!.y - s.at.y;
      const len2 = dx * dx + dy * dy;
      let t = len2 === 0 ? 0 : ((p.x - s.at.x) * dx + (p.y - s.at.y) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(s.at.x + t * dx - p.x, s.at.y + t * dy - p.y) <= eps * 1.5;
    };
    for (const it of pointItems) {
      const isBusSide = it.kind === 'busentry';
      const k = keyOf(q(it.at.x, eps), q(it.at.y, eps));
      const wireHit = wireEnds.get(k);
      const busHit = busEnds.get(k);
      const canBus = it.kind === 'label' || it.kind === 'global' || it.kind === 'hier' || it.kind === 'sheetpin' || isBusSide;
      if (wireHit !== undefined) uf.union(ix(it), wireHit);
      if (canBus && busHit !== undefined) uf.union(ix(it), busHit);
      if (it.kind !== 'label' && it.kind !== 'global' && it.kind !== 'hier' && it.kind !== 'junction') continue;
      for (const s of grid.get(Math.floor(it.at.x / cell) + ':' + Math.floor(it.at.y / cell)) ?? []) {
        if (s.kind === 'bus' && !canBus && it.kind !== 'junction') continue;
        if (onSegment(it.at, s)) uf.union(ix(it), ix(s));
      }
    }
    const ptMap = new Map<string, number>();
    for (const it of pointItems) {
      if (it.kind === 'busentry') continue;
      const k = keyOf(q(it.at.x, eps), q(it.at.y, eps));
      const ex = ptMap.get(k);
      if (ex === undefined) ptMap.set(k, ix(it));
      else uf.union(ex, ix(it));
    }

    // 子圖
    const rootToSub = new Map<number, number>();
    const subOf = (it: GItem): number => {
      const r = uf.find(ix(it));
      let s = rootToSub.get(r);
      if (s === undefined) {
        s = subs.length;
        rootToSub.set(r, s);
        subs.push({ id: s, sheet: inst, items: [], bus: false, virtual: false, drivers: [], keys: new Set(), net: -1 });
      }
      it.sub = s;
      subs[s]!.items.push(it);
      return s;
    };
    for (const it of local) {
      if (it.kind === 'directive') continue;
      const si = subOf(it);
      if (it.kind === 'bus') subs[si]!.bus = true;
    }
    const busPorts = new Map<number, { members: string[]; key: (m: string) => string; kind: 'label' | 'pin' | 'pin-parent' }[]>();
    const addPort = (si: number, members: string[], key: (m: string) => string, kind: 'label' | 'pin' | 'pin-parent' = 'label'): void => {
      let a = busPorts.get(si);
      if (!a) busPorts.set(si, (a = []));
      a.push({ members, key, kind });
    };
    const localKey = (name: string): string => `L${inst.instancePath}|${name}`;
    const addKey = (si: number, k: string): void => {
      subs[si]!.keys.add(k);
      let a = keyToSubs.get(k);
      if (!a) keyToSubs.set(k, (a = []));
      if (!a.includes(si)) a.push(si);
    };
    const prefix = inst.namePath;
    for (const it of local) {
      if (it.sub < 0 || it.kind === 'directive') continue;
      const si = it.sub;
      const sub = subs[si]!;
      const isBus = sub.bus;
      switch (it.kind) {
        case 'pin': {
          const pr = it.pin!;
          if (pr.implicitNet !== undefined) {
            if (pr.implicitLocal) {
              sub.drivers.push({ priority: PRI.POWER_PIN, name: prefix + escapeNet(pr.implicitNet), text: pr.implicitNet, depth: inst.depth, item: it });
              addKey(si, localKey(pr.implicitNet));
            } else {
              sub.drivers.push({ priority: PRI.POWER_PIN, name: escapeNet(pr.implicitNet), text: pr.implicitNet, depth: inst.depth, item: it });
              addKey(si, `G|${pr.implicitNet}`);
            }
          }
          break;
        }
        case 'label':
        case 'global':
        case 'hier': {
          const text = it.text ?? '';
          if (isBus) {
            const mem = expandBusMembers(text, aliases) ?? [];
            addPort(si, mem, it.kind === 'global' ? (m) => `G|${m}` : localKey);
            for (const m of mem) {
              const global = it.kind === 'global';
              const vs = ensureKey(global ? `G|${m}` : localKey(m));
              subs[vs]!.drivers.push({ priority: global ? PRI.GLOBAL_LABEL : it.kind === 'hier' ? PRI.HIER_LABEL + 0.5 : PRI.BUS_MEMBER, name: (global ? '' : prefix) + escapeNet(m), text: m, depth: inst.depth, item: it });
            }
            break;
          }
          if (it.kind === 'global') {
            sub.drivers.push({ priority: PRI.GLOBAL_LABEL, name: escapeNet(text), text, depth: inst.depth, item: it });
            addKey(si, `G|${text}`);
          } else {
            sub.drivers.push({ priority: it.kind === 'hier' ? PRI.HIER_LABEL : PRI.LOCAL_LABEL, name: prefix + escapeNet(text), text, depth: inst.depth, item: it });
            addKey(si, localKey(text));
          }
          break;
        }
        case 'sheetpin': {
          const text = it.text ?? '';
          const childInst = insts.find((c) => c.parent === inst && c.sheetNode && (c.sheetNode.text('uuid') ?? '') === it.sheetUuid);
          if (isBus) {
            const mem = expandBusMembers(text, aliases) ?? [text];
            addPort(si, mem, localKey, 'pin-parent');
            if (childInst) addPort(si, mem, (m) => `L${childInst.instancePath}|${m}`, 'pin');
          } else {
            sub.drivers.push({ priority: PRI.SHEET_PIN, name: prefix + escapeNet(text), text, depth: inst.depth, item: it });
            if (childInst) sheetPinLinks.push({ sub: si, name: text, childInstance: childInst.instancePath });
          }
          break;
        }
        default:
      }
    }
    for (const all of busPorts.values()) {
      const ports = all.some((p) => p.kind === 'label') ? all.filter((p) => p.kind !== 'pin-parent') : all;
      for (let i = 1; i < ports.length; i++) {
        const a = ports[0]!;
        const b = ports[i]!;
        if (a.members.length !== b.members.length) continue;
        a.members.forEach((m, k) => keyLinks.push([ensureKey(a.key(m)), ensureKey(b.key(b.members[k]!))]));
      }
    }
  }

  // 跨圖紙合併
  const uf = new UF(subs.length);
  uf.grow(subs.length);
  for (const list of keyToSubs.values()) for (let i = 1; i < list.length; i++) uf.union(list[0]!, list[i]!);
  for (const l of sheetPinLinks) for (const other of keyToSubs.get(`L${l.childInstance}|${l.name}`) ?? []) uf.union(l.sub, other);
  for (const [k, owners] of keyToSubs) {
    if (k.charCodeAt(0) !== 76) continue;
    const g = keyToSubs.get(`G|${k.slice(k.indexOf('|') + 1)}`);
    if (g) uf.union(owners[0]!, g[0]!);
  }
  for (const [a, b] of keyLinks) uf.union(a, b);

  const groups = new Map<number, number[]>();
  subs.forEach((_, i) => {
    const r = uf.find(i);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = []));
    g.push(i);
  });
  const nets: GNet[] = [];
  for (const g of groups.values()) {
    const net: GNet = { id: nets.length, subs: g, pins: [], labels: [], drivers: [], bus: false };
    for (const si of g) {
      const s = subs[si]!;
      s.net = net.id;
      if (s.bus) net.bus = true;
      net.drivers.push(...s.drivers);
      for (const it of s.items) {
        if (it.kind === 'pin') net.pins.push(it);
        else if (it.kind === 'label' || it.kind === 'global' || it.kind === 'hier') net.labels.push(it);
      }
    }
    net.drivers.sort((a, b) => b.priority - a.priority || a.depth - b.depth || cmpName(a.name, b.name));
    nets.push(net);
  }
  return { design, items, subs, nets, bySheet, aliases };
}

/** 方便函式：符號圖元（符號座標）→ 腳位連線點的集合（與 `buildGraph` 相同的位置計算）。 */
export function symbolPinPositions(doc: SchematicDoc, symNode: SList): { pin: SymPin; at: Vec2 }[] {
  const sym = readSymbolInstance(symNode);
  const def = doc.libSymbolNode(sym.libName ?? sym.libId) ?? doc.libSymbolNode(sym.libId);
  if (!def) return [];
  const shape = extractSymbol(def);
  const t = symbolTransform(sym.at, sym.angle, sym.mirror);
  return symbolItems(shape, sym.unit, sym.bodyStyle).pins.map((pin) => ({ pin, at: pinPosition(pin, t) }));
}
