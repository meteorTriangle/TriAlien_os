import type { Vec2 } from '../geom/vec';
import { SList } from '../sexpr/types';
import { extractSymbol, pinPosition, symbolItems, symbolTransform, type SymbolShape } from '../extract/symbol';
import { getAt, readPts } from '../model/base';
import { readSheet, readSymbolInstance, SchematicDoc, type SchSheet, type SchSymbolInstance } from '../model/schematic';
import { Netlist, type NetComponent, type NetEntry } from '../formats/netlist';
import { UnionFind } from './union-find';

/** 載入子圖：`filename` 是 sheet 的 `Sheetfile` 屬性值；找不到回傳 undefined（該 sheet 當作空的）。 */
export type SheetLoader = (filename: string) => SchematicDoc | undefined;

/**
 * 腳位名稱 `~`（沒有名稱）的處理隨檔案格式版本而異（以 kicad-cli 10.0.8 二分法實測）：
 * 版本 ≥ 20250318 的檔案，`~` 是一般名稱（`Net-(R1-~-Pad1)`）；更舊的檔案讀入時 `~` 視為沒有名稱（`Net-(R1-Pad1)`）。
 */
export const TILDE_NAME_FORMAT_VERSION = 20250318;

export interface SchConnectivityOptions {
  loadSheet?: SheetLoader;
  /** 專案名稱，用來挑選 `(instances (project …))`；省略時接受任何專案名稱。 */
  projectName?: string;
  /** 子圖遞迴上限（防止循環參照），預設 32。 */
  maxSheetDepth?: number;
  /** 包含「不輸出到電路板」（`on_board no`）的符號；預設排除，與 kicad-cli 網表一致。 */
  includeOffBoard?: boolean;
  /** 點座標比對的容差（mm），預設 0.0001。 */
  epsilon?: number;
}

export interface SchPinRef {
  ref: string;
  /** 腳號。 */
  number: string;
  name: string;
  type: string;
  /** 原理圖座標。 */
  at: Vec2;
  /** `Sheetfile` 層級路徑，例如 `/` 或 `/ampli_ht_vertical/`。 */
  sheetPath: string;
  /** 同一個符號內有其他腳位用相同名稱（自動 net 名稱要加 `-Pad腳號` 才不會重複）。 */
  dupName?: boolean;
  /** 多單元符號的單元字母（`A`、`B`…），單單元符號為空字串；自動 net 名稱用 `REF+字母`。 */
  unitLabel: string;
  /** 符號 uuid。 */
  symbolUuid?: string;
  /** 含頁面實例 uuid 的路徑（`/rootUuid/sheetUuid`）。 */
  instancePath: string;
  /** 這個腳位所在的連線上有「不連接」標記（網表的腳位型別寫成 `passive+no_connect`）。 */
  noConnect?: boolean;
}

export interface SchNet {
  code: number;
  name: string;
  /** 沒有任何標籤／電源名稱，由腳位自動命名（`Net-(…)`、`unconnected-(…)`）。 */
  auto: boolean;
  pins: SchPinRef[];
  /** 標籤（含 `scope`：global／local／hier／power）。 */
  labels: { text: string; kind: string; sheetPath: string; at: Vec2 }[];
}

export interface SchConnectivity {
  nets: SchNet[];
  /** `REF.PIN` → net 名稱。 */
  pinNet: Map<string, string>;
  components: { ref: string; value: string; footprint: string; libId: string; sheetPath: string; instancePath: string; uuid?: string; properties: Map<string, string> }[];
  warnings: string[];
  /** 偵測到的圖紙實例數（含根圖）。 */
  sheetInstances: number;
  /** 有名稱（標籤或電源）但沒有任何元件腳位的網路名稱，含有標籤的 bus（KiCad 網表會替它們編號但不輸出）。 */
  pinlessNets: string[];
}

interface PointItem {
  at: Vec2;
  kind: 'pin' | 'label' | 'global' | 'hier' | 'sheetpin' | 'junction' | 'noconnect' | 'busentry-a' | 'busentry-b';
  /** 指向 `Sub` 的索引（在 analyze 後由 union-find 根決定）。 */
  idx: number;
  pin?: SchPinRef & { global?: string; local?: boolean };
  text?: string;
  shape?: string;
}

interface Driver {
  priority: number;
  /** 完整的 net 名稱（已加路徑前綴）。 */
  name: string;
  /** 不含路徑的名稱（同優先權時先比這個）。 */
  text: string;
  /** 圖紙深度（同名時較深者優先）。 */
  depth: number;
}

/**
 * driver 優先權（大者為 net 名稱）。bus 成員：區域 bus 標籤的成員（BUS_MEMBER）> 階層 bus 標籤的成員（HIER_BUS_MEMBER）
 * > 一般區域標籤。kicad-cli 實測：父圖紙的 bus 只有 sheet pin（沒有標籤）時，成員名稱來自子圖紙的階層 bus 標籤，
 * 並覆蓋父圖紙上以同名區域標籤接到該成員的 net（royalblue54L_feather 的 `/Debugger/SWD_TRG.~{RESET}`）；
 * 但另一張子圖紙同一條 bus 上的區域 bus 標籤仍優先（vme-wren 的 `/io_drivers_fp/F_IO0`）。
 */
const PRI = { PIN: 1, SHEET_PIN: 2, HIER_LABEL: 3, LOCAL_LABEL: 4, HIER_BUS_MEMBER: 4.25, BUS_MEMBER: 4.5, POWER_PIN: 5, GLOBAL_LABEL: 6 } as const;

interface Sub {
  pins: SchPinRef[];
  labels: SchNet['labels'];
  drivers: Driver[];
  /** 此子圖屬於哪些 key（區域 `L<實例路徑>|名稱`、全域 `G|名稱`）。 */
  keys: Set<string>;
  noConnect: boolean;
}

const q = (v: number, eps: number): number => Math.round(v / eps);

const keyOf = (x: number, y: number): string => `${x},${y}`;

/** `PREFIX{成員…}`：結尾的最外層大括號且其前一字元不是 `_ ^ ~ $`（那些是下標／上標／上橫線標記）。 */
function splitGroup(name: string): { prefix: string; body: string } | undefined {
  if (!name.endsWith('}')) return undefined;
  let depth = 0;
  for (let i = name.length - 1; i >= 0; i--) {
    const c = name[i];
    if (c === '}') depth++;
    else if (c === '{') {
      depth--;
      if (depth === 0) {
        const before = name[i - 1];
        if (before === '_' || before === '^' || before === '~' || before === '$') return undefined;
        return { prefix: name.slice(0, i), body: name.slice(i + 1, -1) };
      }
    }
  }
  return undefined;
}

/** 以空白或逗號切開群組成員（大括號內不切）。 */
function splitMembers(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of body) {
    if (c === '{') depth++;
    else if (c === '}') depth--;
    if (depth === 0 && (c === ',' || c === ' ' || c === '\t')) {
      if (cur !== '') out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur !== '') out.push(cur);
  return out;
}

/** 展開 bus 標籤成員：`D[0..3]` → D0…D3；`{A B}` → A、B；`PREFIX{A B}`；別名展開。回傳 undefined 表示不是 bus 名稱。 */
export function expandBusMembers(name: string, aliases: Map<string, string[]> = new Map(), depth = 0): string[] | undefined {
  if (depth > 8) return undefined;
  const vec = /^(.*?)\[(\d+)\.\.(\d+)\]$/.exec(name);
  if (vec) {
    const lo = Math.min(Number(vec[2]), Number(vec[3]));
    const hi = Math.max(Number(vec[2]), Number(vec[3]));
    if (hi - lo > 4096) return undefined;
    const out: string[] = [];
    for (let i = lo; i <= hi; i++) out.push(`${vec[1]}${i}`);
    return out;
  }
  const grp = splitGroup(name);
  if (grp) {
    const prefix = grp.prefix;
    const out: string[] = [];
    for (const part of splitMembers(grp.body)) {
      const sub = expandBusMembers(part, aliases, depth + 1);
      const members = sub ?? [part];
      for (const m of members) out.push(prefix === '' ? m : `${prefix}.${m}`);
    }
    return out;
  }
  const al = aliases.get(name);
  if (al) return al.flatMap((m) => expandBusMembers(m, aliases, depth + 1) ?? [m]);
  return undefined;
}

interface SheetInst {
  doc: SchematicDoc;
  /** 以 `/` 分隔的圖紙名稱路徑，根圖 `/`。 */
  namePath: string;
  /** uuid 路徑，根圖 `/<rootUuid>`。 */
  instancePath: string;
  parent?: SheetInst;
  sheetNode?: SList;
  depth: number;
}

/** 計算原理圖（含階層）的 net 與腳位歸屬。 */
export function buildSchConnectivity(root: SchematicDoc, opts: SchConnectivityOptions = {}): SchConnectivity {
  const eps = opts.epsilon ?? 1e-4;
  const warnings: string[] = [];
  const maxDepth = opts.maxSheetDepth ?? 32;
  const rootInst: SheetInst = { doc: root, namePath: '/', instancePath: `/${root.uuid}`, depth: 0 };

  const insts: SheetInst[] = [];
  const stack: SheetInst[] = [rootInst];
  while (stack.length > 0) {
    const inst = stack.pop()!;
    insts.push(inst);
    if (inst.depth >= maxDepth) {
      warnings.push(`sheet nesting deeper than ${maxDepth} at ${inst.namePath}`);
      continue;
    }
    for (const sh of inst.doc.sheets()) {
      const child = opts.loadSheet?.(sh.file);
      if (!child) {
        if (opts.loadSheet) warnings.push(`sheet file not found: ${sh.file}`);
        continue;
      }
      let cyc = false;
      for (let p: SheetInst | undefined = inst; p; p = p.parent) if (p.doc === child) cyc = true;
      if (cyc) {
        warnings.push(`recursive sheet reference: ${sh.file}`);
        continue;
      }
      stack.push({ doc: child, namePath: `${inst.namePath}${sh.name}/`, instancePath: `${inst.instancePath}/${sh.uuid ?? ''}`, parent: inst, sheetNode: sh.node, depth: inst.depth + 1 });
    }
  }

  // bus alias 是整份設計共用的（定義在任一張圖都能被任何一張圖使用）
  const aliases = new Map<string, string[]>();
  for (const inst of insts) for (const [k, v] of inst.doc.busAliases()) if (!aliases.has(k)) aliases.set(k, v);

  const subs: Sub[] = [];
  const keyToSubs = new Map<string, number[]>();
  const sheetPinLinks: { sub: number; name: string; childInstance: string }[] = [];
  const keyLinks: [number, number][] = [];
  const components: SchConnectivity['components'] = [];
  /** 有標籤的 bus 名稱（KiCad 網表把 bus 也當成一個網路編號，但不輸出）。 */
  const busNetNames = new Set<string>();
  /** 階層 bus：`<子圖紙實例路徑>|<名稱>` → 父圖紙上接到該 sheet pin 的 bus 子圖。 */
  const parentBusOf = new Map<string, number>();
  /** 沒有標籤的父圖 bus → 接上的子圖階層標籤名稱（只有排序最前的那個當 bus 名稱）。 */
  const hierBusCandidates = new Map<number, string[]>();

  // 每個 sheet 實例的 (名稱 → 該實例中的 sub) 對應 hier label
  for (const inst of insts) analyzeSheet(inst);

  function refOf(sym: SchSymbolInstance, inst: SheetInst): { ref: string; unit: number } {
    let hit = sym.instances.find((i) => i.path === inst.instancePath && (!opts.projectName || i.project === opts.projectName));
    hit ??= sym.instances.find((i) => i.path === inst.instancePath);
    if (hit) return { ref: hit.reference, unit: hit.unit };
    return { ref: sym.properties.get('Reference') ?? '?', unit: sym.unit };
  }

  function analyzeSheet(inst: SheetInst): void {
    const doc = inst.doc;
    const items: PointItem[] = [];
    const wireSegs: { a: Vec2; b: Vec2; bus: boolean }[] = [];
    const addSeg = (n: SList, bus: boolean): void => {
      const p = readPts(n.child('pts'));
      if (p.length >= 2) wireSegs.push({ a: p[0]!, b: p[1]!, bus });
    };
    for (const w of doc.wires()) addSeg(w, false);
    for (const b of doc.buses()) addSeg(b, true);

    const shapeByName = new Map<string, SymbolShape>();
    const shapeOf = (name: string): SymbolShape | undefined => {
      let s = shapeByName.get(name);
      if (!s) {
        const n = doc.libSymbolNode(name);
        if (!n) return undefined;
        s = extractSymbol(n);
        shapeByName.set(name, s);
      }
      return s;
    };

    // 節點：0..nSeg-1 線段（wire 與 bus 各自的 domain），其後為點項目
    const nodes: { kind: 'wire' | 'bus' | 'pt'; item?: PointItem; seg?: number }[] = [];
    wireSegs.forEach((s, i) => nodes.push({ kind: s.bus ? 'bus' : 'wire', seg: i }));

    const sheetPath = inst.namePath;

    // 符號與腳位
    const tildeUnnamed = doc.version < TILDE_NAME_FORMAT_VERSION;
    for (const symNode of doc.symbolNodes()) {
      const sym = readSymbolInstance(symNode);
      const shape = shapeOf(sym.libName ?? sym.libId) ?? shapeOf(sym.libId);
      const { ref, unit } = refOf(sym, inst);
      const isPower = shape?.power !== undefined && shape.power !== 'none';
      const isVirtual = ref.startsWith('#');
      if (!sym.onBoard && !opts.includeOffBoard && !isPower) continue;
      if (!isPower && !isVirtual) {
        components.push({ ref, value: sym.properties.get('Value') ?? '', footprint: sym.properties.get('Footprint') ?? '', libId: sym.libId, sheetPath, instancePath: inst.instancePath, uuid: sym.uuid, properties: sym.properties });
      }
      if (!shape) {
        warnings.push(`lib symbol "${sym.libId}" not found in ${sheetPath}`);
        continue;
      }
      const t = symbolTransform(sym.at, sym.angle, sym.mirror);
      const { pins } = symbolItems(shape, unit, sym.bodyStyle);
      for (const p of pins) {
        const at = pinPosition(p, t);
        const instPin = sym.pins.find((x) => x.number === p.number);
        const alt = instPin?.alternate ? p.alternates.find((a) => a.name === instPin.alternate) : undefined;
        const rawName = alt?.name ?? p.name;
        const name = tildeUnnamed && rawName === '~' ? '' : rawName;
        const ptype = alt?.type ?? p.type;
        const pr: SchPinRef & { global?: string; local?: boolean } = { ref, number: p.number, name, type: ptype, dupName: pins.some((o) => o !== p && o.name === p.name), at, sheetPath, unitLabel: shape.unitCount > 1 ? unitLetters(unit) : '', symbolUuid: sym.uuid, instancePath: inst.instancePath };
        if (ptype === 'power_in' && (isPower || p.hidden)) {
          const value = isPower ? (sym.properties.get('Value') ?? name) : name;
          pr.global = value;
          pr.local = isPower && shape.power === 'local';
        }
        const idx = nodes.length;
        nodes.push({ kind: 'pt', item: { at, kind: 'pin', idx, pin: pr } });
        items.push(nodes[idx]!.item!);
      }
    }

    // 標籤、sheet pin、junction、no-connect、bus entry
    const pushPt = (kind: PointItem['kind'], at: Vec2, extra: Partial<PointItem> = {}): void => {
      const idx = nodes.length;
      const item: PointItem = { at, kind, idx, ...extra };
      nodes.push({ kind: 'pt', item });
      items.push(item);
    };
    for (const l of doc.labels()) pushPt('label', atOf(l), { text: unescapeLabel(l.argText(0) ?? '') });
    for (const l of doc.globalLabels()) pushPt('global', atOf(l), { text: unescapeLabel(l.argText(0) ?? '') });
    for (const l of doc.hierLabels()) pushPt('hier', atOf(l), { text: unescapeLabel(l.argText(0) ?? '') });
    for (const j of doc.junctions()) pushPt('junction', atOf(j));
    for (const j of doc.noConnects()) pushPt('noconnect', atOf(j));
    const childSheets: SchSheet[] = doc.sheetNodes().map(readSheet);
    for (const sh of childSheets) {
      for (const sp of sh.pins) pushPt('sheetpin', sp.at, { text: unescapeLabel(sp.name), shape: sh.uuid });
    }
    for (const be of doc.busEntries()) {
      const a = atOf(be);
      const size = be.child('size');
      pushPt('busentry-a', a);
      pushPt('busentry-b', { x: a.x + (size?.argNum(0) ?? 0), y: a.y + (size?.argNum(1) ?? 0) });
    }

    // union-find：線段端點／點項目同座標；點落在線段內部
    const uf = new UnionFind(nodes.length);
    const wireEnds = new Map<string, number>();
    const busEnds = new Map<string, number>();
    const addEnd = (map: Map<string, number>, p: Vec2, id: number): void => {
      const k = keyOf(q(p.x, eps), q(p.y, eps));
      const ex = map.get(k);
      if (ex === undefined) map.set(k, id);
      else uf.union(ex, id);
    };
    wireSegs.forEach((s, i) => {
      const m = s.bus ? busEnds : wireEnds;
      addEnd(m, s.a, i);
      addEnd(m, s.b, i);
      uf.union(i, i);
    });
    // 同一線段兩端已因為同一節點而相連
    // 網格索引：用來找「點落在線段中間」
    const cell = 5.08;
    const grid = new Map<string, number[]>();
    const cellKey = (cx: number, cy: number): string => cx + ':' + cy;
    wireSegs.forEach((s, i) => {
      const x0 = Math.floor(Math.min(s.a.x, s.b.x) / cell);
      const x1 = Math.floor(Math.max(s.a.x, s.b.x) / cell);
      const y0 = Math.floor(Math.min(s.a.y, s.b.y) / cell);
      const y1 = Math.floor(Math.max(s.a.y, s.b.y) / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) return;
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const k = cellKey(cx, cy);
        let g = grid.get(k);
        if (!g) grid.set(k, (g = []));
        g.push(i);
      }
    });
    const onSegment = (p: Vec2, s: { a: Vec2; b: Vec2 }): boolean => {
      const dx = s.b.x - s.a.x;
      const dy = s.b.y - s.a.y;
      const len2 = dx * dx + dy * dy;
      let t = len2 === 0 ? 0 : ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(s.a.x + t * dx - p.x, s.a.y + t * dy - p.y) <= eps * 1.5;
    };
    const candidates = (p: Vec2): number[] => grid.get(cellKey(Math.floor(p.x / cell), Math.floor(p.y / cell))) ?? [];

    for (const it of items) {
      const isBusSide = it.kind === 'busentry-a' || it.kind === 'busentry-b';
      const k = keyOf(q(it.at.x, eps), q(it.at.y, eps));
      // 標籤可在 wire 或 bus 上；其他點項目只連 wire（bus entry 兩端分別連 wire 與 bus）
      const wireHit = wireEnds.get(k);
      const busHit = busEnds.get(k);
      const canBus = it.kind === 'label' || it.kind === 'global' || it.kind === 'hier' || it.kind === 'sheetpin' || isBusSide;
      if (wireHit !== undefined) uf.union(it.idx, wireHit);
      if (canBus && busHit !== undefined) uf.union(it.idx, busHit);
      // 只有標籤與 junction 能接在線段中間（腳位、sheet pin、導線端點不行；由 kicad-cli 實測確認）
      if (it.kind !== 'label' && it.kind !== 'global' && it.kind !== 'hier' && it.kind !== 'junction') continue;
      for (const si of candidates(it.at)) {
        const s = wireSegs[si]!;
        if (s.bus && !canBus && it.kind !== 'junction') continue;
        if (onSegment(it.at, s)) uf.union(it.idx, si);
      }
    }
    // 同一個點的所有 pin / 標籤彼此相連（即使沒有 wire）
    const ptMap = new Map<string, number>();
    for (const it of items) {
      if (it.kind === 'busentry-a' || it.kind === 'busentry-b') continue;
      const k = keyOf(q(it.at.x, eps), q(it.at.y, eps));
      const ex = ptMap.get(k);
      if (ex === undefined) ptMap.set(k, it.idx);
      else uf.union(ex, it.idx);
    }

    // 收集成子圖
    const rootToSub = new Map<number, number>();
    const subOf = (idx: number): number => {
      const r = uf.find(idx);
      let s = rootToSub.get(r);
      if (s === undefined) {
        s = subs.length;
        rootToSub.set(r, s);
        subs.push({ pins: [], labels: [], drivers: [], keys: new Set(), noConnect: false });
      }
      return s;
    };
    const busSubs = new Set<number>();
    const busPorts = new Map<number, { members: string[]; key: (m: string) => string; kind: 'label' | 'pin' | 'pin-parent' }[]>();
    const addPort = (si: number, members: string[], key: (m: string) => string, kind: 'label' | 'pin' | 'pin-parent' = 'label'): void => {
      let a = busPorts.get(si);
      if (!a) busPorts.set(si, (a = []));
      a.push({ members, key, kind });
    };
    wireSegs.forEach((s, i) => {
      const si = subOf(i);
      if (s.bus) {
        busSubs.add(si);
      }
    });
    const localKey = (name: string): string => `L${inst.instancePath}|${name}`;
    const addKey = (si: number, k: string): void => {
      subs[si]!.keys.add(k);
      let a = keyToSubs.get(k);
      if (!a) keyToSubs.set(k, (a = []));
      if (!a.includes(si)) a.push(si);
    };
    const prefix = inst.namePath;
    for (const it of items) {
      const si = subOf(it.idx);
      const sub = subs[si]!;
      const isBus = busSubs.has(si);
      switch (it.kind) {
        case 'pin': {
          const pr = it.pin!;
          sub.pins.push(pr);
          if (pr.global !== undefined) {
            if (pr.local) {
              sub.drivers.push({ priority: PRI.POWER_PIN, name: prefix + escapeNet(pr.global), text: pr.global, depth: inst.depth });
              addKey(si, localKey(pr.global));
            } else {
              sub.drivers.push({ priority: PRI.POWER_PIN, name: escapeNet(pr.global), text: pr.global, depth: inst.depth });
              addKey(si, `G|${pr.global}`);
            }
            sub.labels.push({ text: pr.global, kind: 'power', sheetPath: prefix, at: it.at });
          }
          break;
        }
        case 'label':
        case 'global':
        case 'hier': {
          const text = it.text ?? '';
          sub.labels.push({ text, kind: it.kind === 'global' ? 'global' : it.kind === 'hier' ? 'hier' : 'local', sheetPath: prefix, at: it.at });
          if (isBus) {
            const mem = expandBusMembers(text, aliases) ?? [];
            addPort(si, mem, it.kind === 'global' ? (m) => `G|${m}` : localKey);
            for (const m of mem) {
              const global = it.kind === 'global';
              const vs = ensureKey(global ? `G|${m}` : localKey(m));
              subs[vs]!.drivers.push({ priority: global ? PRI.GLOBAL_LABEL : it.kind === 'hier' ? PRI.HIER_BUS_MEMBER : PRI.BUS_MEMBER, name: (global ? '' : prefix) + escapeNet(m), text: m, depth: inst.depth });
            }
            break;
          }
          if (it.kind === 'global') {
            sub.drivers.push({ priority: PRI.GLOBAL_LABEL, name: escapeNet(text), text, depth: inst.depth });
            addKey(si, `G|${text}`);
          } else {
            sub.drivers.push({ priority: it.kind === 'hier' ? PRI.HIER_LABEL : PRI.LOCAL_LABEL, name: prefix + escapeNet(text), text, depth: inst.depth });
            addKey(si, localKey(text));
          }
          break;
        }
        case 'sheetpin': {
          const text = it.text ?? '';
          const childInst = insts.find((c) => c.parent === inst && c.sheetNode && (c.sheetNode.text('uuid') ?? '') === it.shape);
          if (isBus) {
            const mem = expandBusMembers(text, aliases) ?? [text];
            addPort(si, mem, localKey, 'pin-parent');
            if (childInst) {
              addPort(si, mem, (m) => `L${childInst.instancePath}|${m}`, 'pin');
              parentBusOf.set(`${childInst.instancePath}|${text}`, si);
            }
          } else {
            sub.drivers.push({ priority: PRI.SHEET_PIN, name: prefix + escapeNet(text), text, depth: inst.depth });
            if (childInst) sheetPinLinks.push({ sub: si, name: text, childInstance: childInst.instancePath });
          }
          break;
        }
        case 'noconnect':
          sub.noConnect = true;
          break;
        default:
      }
    }
    // 每條有標籤的 bus 以優先權最高的標籤命名（全域 > 區域 > 階層）。階層標籤的 bus 與父圖上接到同名 sheet pin 的 bus 是同一條：
    // 父圖的 bus 有（全域或區域）標籤時名稱由父圖決定；只有 sheet pin 沒有標籤時才由子圖的階層標籤命名（kicad-cli 實測）
    for (const si of busSubs) {
      let best: { pri: number; name: string } | undefined;
      for (const l of subs[si]!.labels) {
        if (l.sheetPath !== prefix) continue;
        let pri = l.kind === 'global' ? PRI.GLOBAL_LABEL : l.kind === 'local' ? PRI.LOCAL_LABEL : l.kind === 'hier' ? PRI.HIER_LABEL : 0;
        if (pri === 0) continue;
        if (l.kind === 'hier') {
          const parent = parentBusOf.get(`${inst.instancePath}|${l.text}`);
          if (parent !== undefined) {
            if (!subs[parent]!.labels.some((x) => x.kind === 'global' || x.kind === 'local')) {
              const cands = hierBusCandidates.get(parent) ?? [];
              cands.push(prefix + escapeNet(l.text));
              hierBusCandidates.set(parent, cands);
            }
            continue;
          }
        }
        const name = (l.kind === 'global' ? '' : prefix) + escapeNet(l.text);
        if (!best || pri > best.pri || (pri === best.pri && cmpName(name, best.name) < 0)) best = { pri, name };
      }
      if (best) busNetNames.add(best.name);
    }
    // 同一條 bus 上有多個向量標籤／階層腳位時，成員依索引位置對應（A[0..3] 與 B[0..3] → A0=B0…）
    for (const all of busPorts.values()) {
      // 階層腳位的名稱只有在這條 bus 沒有任何標籤時才當作父層的成員名稱
      const ports = all.some((p) => p.kind === 'label') ? all.filter((p) => p.kind !== 'pin-parent') : all;
      for (let i = 1; i < ports.length; i++) {
        const a = ports[0]!;
        const b = ports[i]!;
        if (a.members.length !== b.members.length) continue;
        a.members.forEach((m, k) => keyLinks.push([ensureKey(a.key(m)), ensureKey(b.key(b.members[k]!))]));
      }
    }
  }

  function ensureKey(k: string): number {
    let a = keyToSubs.get(k);
    if (!a) {
      subs.push({ pins: [], labels: [], drivers: [], keys: new Set([k]), noConnect: false });
      keyToSubs.set(k, (a = [subs.length - 1]));
    }
    return a[0]!;
  }

  function atOf(n: SList): Vec2 {
    const a = getAt(n);
    return { x: a.x, y: a.y };
  }

  // 合併：同 key 的子圖；sheet pin ↔ 子圖紙 hier label／同名 key
  const uf = new UnionFind(subs.length);
  for (const list of keyToSubs.values()) for (let i = 1; i < list.length; i++) uf.union(list[0]!, list[i]!);
  for (const l of sheetPinLinks) {
    for (const other of keyToSubs.get(`L${l.childInstance}|${l.name}`) ?? []) uf.union(l.sub, other);
  }
  // 「不連接」標記：在標記所在的連線上，並經由 sheet pin 與階層標籤的連接傳到另一層（網表的腳位型別寫成 `passive+no_connect`）
  const ncSubs = new Set<number>();
  subs.forEach((s, i) => s.noConnect && ncSubs.add(i));
  for (let changed = true; changed; ) {
    changed = false;
    for (const l of sheetPinLinks) {
      const others = keyToSubs.get(`L${l.childInstance}|${l.name}`) ?? [];
      const all = [l.sub, ...others];
      if (all.some((x) => ncSubs.has(x))) for (const x of all) if (!ncSubs.has(x)) (ncSubs.add(x), (changed = true));
    }
  }

  // 同一張圖上，區域標籤與同名的全域標籤／電源會連在一起（kicad-cli 實測）
  for (const [k, owners] of keyToSubs) {
    if (k.charCodeAt(0) !== 76) continue;
    const g = keyToSubs.get(`G|${k.slice(k.indexOf('|') + 1)}`);
    if (g) uf.union(owners[0]!, g[0]!);
  }
  for (const [a, b] of keyLinks) {
    uf.union(a, b);
  }

  const groups = new Map<number, number[]>();
  subs.forEach((_, i) => {
    const r = uf.find(i);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = []));
    g.push(i);
  });

  const nets: SchNet[] = [];
  const pinlessNames = new Set<string>();
  const used = new Set<string>();
  const pinNet = new Map<string, string>();
  const pending: { noConnect: boolean; auto: boolean; sortName: string; pins: SchPinRef[]; labels: SchNet['labels']; cand: string; ordinal: number }[] = [];
  for (const g of groups.values()) {
    const pins: SchPinRef[] = [];
    const hierNc: SchPinRef[] = [];
    const labels: SchNet['labels'] = [];
    const drivers: Driver[] = [];
    for (const si of g) {
      const s = subs[si]!;
      // 「不連接」標記只在那條連線上剛好一個元件腳位時才標到腳位上；標記接在一條多腳位的連線末端（例如 GND）不會標任何腳位（kicad-cli 實測）
      pins.push(...(s.noConnect && s.pins.filter((p) => !p.ref.startsWith('#')).length === 1 ? s.pins.map((p) => ({ ...p, noConnect: true })) : s.pins));
      if (!s.noConnect && ncSubs.has(si)) hierNc.push(...s.pins);
      labels.push(...s.labels);
      drivers.push(...s.drivers);
    }
    let realPins = pins.filter((p) => !p.ref.startsWith('#'));
    // 標記在另一層的 sheet pin 上：只有網路上剛好一個腳位時才算這個腳位「不連接」（kicad-cli 實測）
    if (realPins.length === 1 && hierNc.includes(realPins[0]!)) realPins = [{ ...realPins[0]!, noConnect: true }];
    if (realPins.length === 0 && drivers.length === 0) continue;
    if (realPins.length === 0) {
      drivers.sort((a, b) => b.priority - a.priority || a.depth - b.depth || cmpName(a.name, b.name));
      pinlessNames.add(drivers[0]!.name);
      continue;
    }
    let name: string | undefined;
    if (drivers.length > 0) {
      drivers.sort((a, b) => b.priority - a.priority || a.depth - b.depth || cmpName(a.name, b.name));
      name = drivers[0]!.name;
    }
    pending.push({ noConnect: g.some((si) => subs[si]!.noConnect), auto: name === undefined, sortName: name ?? '', pins: realPins, labels, cand: name ?? '', ordinal: pending.length });
  }
  for (const p of pending) {
    if (p.auto) {
      const sorted = [...p.pins].sort((a, b) => Number(hasShownName(b)) - Number(hasShownName(a)) || cmpName(autoName(a, false), autoName(b, false)));
      const lone = p.pins.length === 1 || p.noConnect;
      p.cand = autoName(sorted[0]!, lone);
    }
  }
  pending.sort((a, b) => (a.cand < b.cand ? -1 : a.cand > b.cand ? 1 : 0));
  for (const p of pending) {
    let nm = p.cand;
    if (used.has(nm)) {
      let i = 1;
      while (used.has(`${nm}_${i}`)) i++;
      nm = `${nm}_${i}`;
    }
    used.add(nm);
    const dedup = new Map<string, SchPinRef>();
    for (const pin of p.pins) if (!dedup.has(`${pin.ref}.${pin.number}`)) dedup.set(`${pin.ref}.${pin.number}`, pin);
    const net: SchNet = { code: nets.length + 1, name: nm, auto: p.auto, pins: [...dedup.values()], labels: p.labels };
    nets.push(net);
    for (const k of dedup.keys()) pinNet.set(k, nm);
  }
  return { nets, pinNet, components, warnings, sheetInstances: insts.length, pinlessNets: [...new Set([...pinlessNames, ...busNetNames, ...[...hierBusCandidates.values()].map((c) => c.sort(cmpName)[0]!)])].filter((n) => !nets.some((x) => x.name === n)) };
}

/** 同優先權的 driver 取名稱最小者（逐字元比較；kicad-cli 實測）。 */
const cmpName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const UNESCAPE: Record<string, string> = { slash: '/', backslash: '\\', dblquote: '"', lt: '<', gt: '>', colon: ':' };

/** 檔案內標籤文字的跳脫還原（`{slash}` → `/` 等，與 KiCad 相同）。 */
export const unescapeLabel = (s: string): string => (s.includes('{') ? s.replace(/\{(slash|backslash|dblquote|lt|gt|colon)\}/g, (_, k: string) => UNESCAPE[k]!) : s);

/** net 名稱跳脫（與 KiCad 相同：`/` → `{slash}`）。 */
export const escapeNet = (s: string): string => s.replace(/\//g, '{slash}');

/** 單元編號 → 字母：1→A … 26→Z、27→AA。 */
export function unitLetters(unit: number): string {
  let n = unit;
  let s = '';
  while (n > 0) {
    n--;
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  }
  return s;
}

/** 腳位是否有可顯示的名稱：空字串、與腳號相同者沒有。 */
const hasName = (p: SchPinRef): boolean => p.name !== '' && p.name !== p.number;

const hasShownName = (p: SchPinRef): boolean => hasName(p) && !p.dupName;

function autoName(p: SchPinRef, lone: boolean): string {
  const pad = `Pad${p.number}`;
  const named = hasName(p);
  const nm = named ? escapeNet(p.name) : '';
  const ref = p.ref + (named ? p.unitLabel : '');
  if (lone) return `unconnected-(${ref}-${nm === '' ? pad : `${nm}-${pad}`})`;
  return `Net-(${ref}-${nm === '' ? pad : p.dupName ? `${nm}-${pad}` : nm})`;
}

/** 轉成 KiCad 網表（`Netlist`），可序列化為 `.net`。 */
export function connectivityToNetlist(c: SchConnectivity, source = ''): Netlist {
  const comps: Partial<NetComponent>[] & { ref: string }[] = c.components.map((k) => ({
    ref: k.ref,
    value: k.value,
    footprint: k.footprint,
    libsource: { lib: k.libId.split(':')[0] ?? '', part: k.libId.includes(':') ? k.libId.slice(k.libId.indexOf(':') + 1) : k.libId, description: '' },
    sheetpath: { names: k.sheetPath, tstamps: k.instancePath },
    tstamps: k.uuid ? [k.uuid] : [],
    fields: new Map(),
    properties: new Map(),
  }));
  const nets = c.nets.map((n): Omit<NetEntry, 'code'> => ({
    name: n.name,
    nodes: n.pins.map((p) => ({ ref: p.ref, pin: p.number, pinfunction: p.name === '' ? undefined : `${p.name}_${p.number}`, pintype: p.type })),
  }));
  return Netlist.create({ source, components: comps, nets });
}

