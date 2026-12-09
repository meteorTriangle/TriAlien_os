// PCB 的放置與排列動作（15-H）：Move Exactly、Position Relative To、Create Array、對齊與分佈、鎖定、Duplicate、Pack and Move、
// Swap。運算在 pcb-core/placement.ts（規則與錄製來源寫在那裡），這裡負責選取、對話框與一步復原。
import type { SList } from '@webos/eda-core';
import {
  alignDeltas,
  childPosition,
  circularArraySteps,
  cloneWithNewUuids,
  distributeDeltas,
  emptyNmBox,
  unionNm,
  gridArraySteps,
  isItemLocked,
  itemBox,
  itemPosition,
  nextRefs,
  nm,
  polarToDelta,
  refOf,
  setItemLocked,
  setRef,
  splitRef,
  footprintAnchors,
  footprintBox,
  selectionItemBox,
  footprintPlacement,
  packLayout,
  transformItem,
  normalizeAfterEdit,
  type AlignKind,
  type ArrayStep,
  type BoardOp,
  type DistributeKind,
  type EditCtx,
  type NmBox,
  type Pickable,
  type Placement,
  type Pt,
  cloneGroupTree,
  type GroupIndex,
} from '@webos/pcb-core';
import type { LengthUnits } from '@webos/kicad-ui';
import {
  ARRAY_DEFAULTS,
  MOVE_EXACT_DEFAULTS,
  POSITION_RELATIVE_DEFAULTS,
  arrayDialog,
  moveExactDialog,
  positionRelativeDialog,
  type ArrayDialogValues,
  type MoveExactValues,
  type PositionRelativeValues,
} from './placement-dialogs';

export interface PlacementHost {
  root(): SList;
  ectx(): EditCtx;
  /** 選取中的頂層物件（封裝的子物件換成封裝，表格格子換成表格；群組保持是群組）。 */
  tops(): Pickable[];
  /** 群組換成它所有的成員物件（巢狀的也展開），其他物件不變。 */
  leaves(items: readonly Pickable[]): Pickable[];
  /** 板上的群組關係（Duplicate 複製群組用）。 */
  groups(): GroupIndex;
  pickOf(n: SList): Pickable | undefined;
  setSelection(items: Pickable[]): void;
  units(): LengthUnits;
  /** 一步復原：改動 `targets`（頂層節點）。 */
  edit(name: string, targets: SList[], fn: () => void): void;
  /** 一步復原：新增節點與修改既有節點（`fn` 裡用 insert／edit）。 */
  transaction(name: string, fn: (ops: { insert(nodes: SList[]): void; edit(nodes: SList[], fn: () => void): void }) => void): void;
  localOrigin(): { x: number; y: number };
  status(text: string): void;
  pickItem(): Promise<Pickable | null>;
  pickPoint(): Promise<{ x: number; y: number } | null>;
  describe(it: Pickable): string;
}

// 同一個工作階段記住對話框的值
let moveExactState: MoveExactValues = { ...MOVE_EXACT_DEFAULTS };
let relativeState: PositionRelativeValues = { ...POSITION_RELATIVE_DEFAULTS };
let arrayState: ArrayDialogValues = structuredClone(ARRAY_DEFAULTS);

const P = (x: number, y: number): Pt => ({ x: nm(x), y: nm(y) });
const mmOf = (p: Pt): { x: number; y: number } => ({ x: p.x / 1e6, y: p.y / 1e6 });

function originOf(root: SList, head: 'grid_origin' | 'aux_axis_origin'): Pt {
  const o = root.child('setup')?.child(head);
  return o ? P(o.argNum(0), o.argNum(1)) : { x: 0, y: 0 };
}

/** 依序套用多個運算（一個物件一次走完，與 KiCad 的提交相同只算一步復原）。 */
function applyOps(n: SList, ops: readonly BoardOp[], ctx: EditCtx): void {
  for (const op of ops) {
    transformItem(n, op, ctx);
    if (op.k !== 'move') normalizeAfterEdit(n);
  }
}

/** 物件的外框（nm）：封裝、走線、過孔、圖形用 KiCad 的規則；其他用畫面的外框。 */
export function boxOf(it: Pickable): NmBox {
  return itemBox(it.node) ?? { minX: nm(it.box.minX), minY: nm(it.box.minY), maxX: nm(it.box.maxX), maxY: nm(it.box.maxY) };
}

/**
 * 旋轉的中心：單一物件用位置；多個用選取中心（Move Item 的「Rotate around selection center」）＝各物件 KiCad 外框
 * （selectionItemBox：封裝含顯示的欄位文字，過孔、走線右下多 1 nm）聯集的中心，(min+max)/2 向零截斷（rec-pcb27 mxmulti、
 * rec-pcb29 mxvias／mxtrk2／mxp1p2／mxp1via：五組都與 KiCad 相同）。
 */
function pivotOf(host: PlacementHost, items: readonly Pickable[]): Pt | undefined {
  if (items.length === 1 && items[0]!.kind !== 'group') return itemPosition(items[0]!.node, host.ectx());
  return centerOf(host.leaves(items));
}

/**
 * 物件 KiCad 外框聯集的中心（nm，向零截斷）。群組的位置也是它（成員外框的聯集）的中心：rec-pcb29 grprot 群組（P2、B1）
 * 按 R 繞 (103.52716, 105.107976) 轉，等於兩個封裝含欄位文字的外框聯集的中心，不吸附格點；grpflip 翻面的 x 也相同。
 */
export function centerOf(items: readonly Pickable[]): Pt | undefined {
  const b = emptyNmBox();
  for (const it of items) unionNm(b, it.fp ? boxOf(it) : (selectionItemBox(it.node) ?? boxOf(it)));
  return Number.isFinite(b.minX) ? { x: Math.trunc((b.minX + b.maxX) / 2), y: Math.trunc((b.minY + b.maxY) / 2) } : undefined;
}

// ── Move Exactly ──────────────────────────────────────────────────────

export async function moveExact(host: PlacementHost): Promise<void> {
  const items = host.tops();
  if (!items.length) return;
  const v = await moveExactDialog({ units: host.units, multi: items.length > 1 }, moveExactState);
  if (!v) return;
  moveExactState = v;
  applyMoveExact(host, items, v);
}

/** Move Exactly 對話框按 OK 之後的運算。 */
export function applyMoveExact(host: PlacementHost, items: readonly Pickable[], v: MoveExactValues): void {
  const d = v.polar ? polarToDelta(v.a, v.b) : P(v.a, v.b);
  const ctx = host.ectx();
  const root = host.root();
  // 旋轉中心：item anchor 用平移後的錨點（rec-pcb27 mxrot），local／drill-place 原點不動
  const pivot0 = v.around === 'anchor' ? pivotOf(host, items) : v.around === 'origin' ? originOf(root, 'aux_axis_origin') : P(host.localOrigin().x, host.localOrigin().y);
  const ops: BoardOp[] = [];
  if (d.x || d.y) ops.push({ k: 'move', d });
  if (v.rot && pivot0) ops.push({ k: 'rotate', c: v.around === 'anchor' ? { x: pivot0.x + d.x, y: pivot0.y + d.y } : pivot0, deg: v.rot });
  if (!ops.length) return;
  const all = host.leaves(items);
  host.edit('Move Exactly', all.map((it) => it.node), () => {
    for (const it of all) applyOps(it.node, ops, ctx);
  });
}

// ── Position Relative To ──────────────────────────────────────────────

export async function positionRelative(host: PlacementHost): Promise<void> {
  const items = host.tops();
  if (!items.length) return;
  const v = await positionRelativeDialog(
    {
      units: host.units,
      pickItem: async () => {
        const it = await host.pickItem();
        const p = it ? (it.fp ? childPosition(it.fp, it.node) : itemPosition(it.node, host.ectx())) : undefined;
        return it && p ? { label: host.describe(it), ...mmOf(p) } : null;
      },
      pickPoint: () => host.pickPoint(),
    },
    relativeState,
  );
  if (!v) return;
  relativeState = v;
  applyPositionRelative(host, items, v);
}

/** Position Relative To 對話框按 OK 之後的運算。 */
export function applyPositionRelative(host: PlacementHost, items: readonly Pickable[], v: PositionRelativeValues): void {
  const root = host.root();
  const ref: Pt =
    v.ref.kind === 'grid' ? originOf(root, 'grid_origin') : v.ref.kind === 'local' ? P(host.localOrigin().x, host.localOrigin().y) : v.ref.kind === 'item' || v.ref.kind === 'point' ? P(v.ref.x, v.ref.y) : { x: 0, y: 0 };
  const off = v.polar ? polarToDelta(v.a, v.b) : P(v.a, v.b);
  const ctx = host.ectx();
  const anchor = pivotOf(host, items);
  if (!anchor) return;
  // 選取的錨點放到「參考點＋位移」（rec-pcb27 pr：B1 (108,104) 距離 3、角度 90 → P2 在 (108,101)；prgrid：格點原點＋(100,100)）
  const d = { x: ref.x + off.x - anchor.x, y: ref.y + off.y - anchor.y };
  if (!d.x && !d.y) return;
  const all = host.leaves(items);
  host.edit('Position Relative', all.map((it) => it.node), () => {
    for (const it of all) transformItem(it.node, { k: 'move', d }, ctx);
  });
}

// ── Create Array ──────────────────────────────────────────────────────

/**
 * 陣列：原來的物件移到**最後一個**位置，前面的位置放新的複本（rec-pcb27 arr、arrkeep、arrcirc、arrtrack：原 uuid 的物件都在最後；
 * 「Source items remain in place」時第一個位置是原位，放的是複本）。參考編號：第一個位置沿用原編號，其餘依序配新編號，
 * 所以原物件拿到最後一個編號（arr：P2…P7，原 P2 變 P7）。Keep existing 時全部同編號。Arrange selection 時不複製，
 * 選取的物件依序放到各位置（推定）。
 */
export async function createArray(host: PlacementHost): Promise<void> {
  const items = host.tops();
  if (!items.length) return;
  const v = await arrayDialog(
    {
      units: host.units,
      pickItem: async () => {
        const it = await host.pickItem();
        const p = it ? (it.fp ? childPosition(it.fp, it.node) : itemPosition(it.node, host.ectx())) : undefined;
        return it && p ? { label: host.describe(it), ...mmOf(p) } : null;
      },
      pickPoint: () => host.pickPoint(),
    },
    arrayState,
  );
  if (!v) return;
  arrayState = v;
  applyArray(host, items, v);
}

/** Create Array 對話框按 OK 之後的運算。 */
export function applyArray(host: PlacementHost, items: readonly Pickable[], v: ArrayDialogValues): void {
  const ctx = host.ectx();
  const root = host.root();
  const source = pivotOf(host, items);
  if (!source) return;
  const steps: ArrayStep[] = v.circular ? circularArraySteps(v.circ, source) : gridArraySteps(v.grid);
  if (steps.length < 1) return;
  const opsOf = (s: ArrayStep, n: SList): BoardOp[] => {
    const ops: BoardOp[] = [];
    if (s.d.x || s.d.y) ops.push({ k: 'move', d: s.d });
    if (s.rot) {
      const p = itemPosition(n, ctx);
      if (p) ops.push({ k: 'rotate', c: p, deg: s.rot });
    }
    return ops;
  };
  // 群組在陣列中的行為沒有錄到：展開成成員各自複製（推定，複本不成群組）
  const nodes = host.leaves(items).map((it) => it.node);
  if (v.arrange) {
    host.edit('Create Array', nodes, () => {
      nodes.forEach((n, i) => {
        const s = steps[Math.min(i, steps.length - 1)]!;
        applyOps(n, opsOf(s, n), ctx);
      });
    });
    return;
  }
  const fps = nodes.filter((n) => n.head === 'footprint');
  const used = new Set(root.children('footprint').map(refOf).filter((r): r is string => !!r));
  // 每個封裝的新編號：位置 1…n−1 依序（含最後一個位置的原物件）
  const refPlan = new Map<SList, string[]>();
  if (!v.keepRefs) {
    for (const fp of fps) {
      const r = refOf(fp) ?? '';
      const { prefix } = splitRef(r);
      const fresh = nextRefs(prefix, used, steps.length - 1);
      for (const x of fresh) used.add(x);
      refPlan.set(fp, fresh);
    }
  }
  const created: SList[] = [];
  host.transaction('Create Array', (t) => {
    // 先算位置 0…n−2 的複本（從原物件的原狀態複製），最後再移動原物件
    for (let i = 0; i < steps.length - 1; i++) {
      for (const n of nodes) {
        const c = cloneWithNewUuids(n);
        applyOps(c, opsOf(steps[i]!, c), ctx);
        if (c.head === 'footprint' && i > 0 && refPlan.has(n)) setRef(c, refPlan.get(n)![i - 1]!);
        created.push(c);
      }
    }
    const last = steps[steps.length - 1]!;
    t.edit(nodes, () => {
      for (const n of nodes) {
        applyOps(n, opsOf(last, n), ctx);
        if (n.head === 'footprint' && steps.length > 1 && refPlan.has(n)) setRef(n, refPlan.get(n)![steps.length - 2]!);
      }
    });
    t.insert(created);
  });
}

// ── 對齊與分佈 ─────────────────────────────────────────────────────────

/** 對齊（參考物件是游標下的選取物件）。 */
export function align(host: PlacementHost, kind: AlignKind, under: Pickable | undefined): void {
  const items = host.tops();
  if (items.length < 2) return;
  const boxes = items.map((it) => unitBox(host, it));
  const ref = under ? items.indexOf(under) : -1;
  const ds = alignDeltas(boxes, kind, ref >= 0 ? ref : undefined);
  moveEach(host, 'Align', items, ds);
}

export function distribute(host: PlacementHost, kind: DistributeKind): void {
  const items = host.tops();
  if (items.length < 3) return;
  moveEach(host, 'Distribute', items, distributeDeltas(items.map((it) => unitBox(host, it)), kind));
}

/** 對齊與分佈的單位外框：群組是成員外框的聯集（群組整個一起移動，推定）。 */
function unitBox(host: PlacementHost, it: Pickable): NmBox {
  if (it.kind !== 'group') return boxOf(it);
  const b = emptyNmBox();
  for (const x of host.leaves([it])) unionNm(b, boxOf(x));
  return b;
}

function moveEach(host: PlacementHost, name: string, items: readonly Pickable[], ds: readonly Pt[]): void {
  const moved = items.filter((_, i) => ds[i]!.x || ds[i]!.y);
  if (!moved.length) return;
  const ctx = host.ectx();
  host.edit(name, host.leaves(moved).map((it) => it.node), () => {
    items.forEach((it, i) => {
      const d = ds[i]!;
      if (d.x || d.y) for (const x of host.leaves([it])) transformItem(x.node, { k: 'move', d }, ctx);
    });
  });
}

// ── 鎖定 ──────────────────────────────────────────────────────────────

/** Lock／Unlock／Toggle Lock：Toggle 時只要有一個沒鎖就全部鎖（推定），否則全部解鎖。焊盤、欄位等封裝子物件不能鎖（rec-pcb26 lock）。 */
export function setLock(host: PlacementHost, mode: 'lock' | 'unlock' | 'toggle'): void {
  const items = host.tops();
  if (!items.length) return;
  const on = mode === 'lock' ? true : mode === 'unlock' ? false : items.some((it) => !isItemLocked(it.node));
  // 群組：群組本身與所有成員一起鎖（rec-pcb29 grplock：群組、P2、B1 都寫 (locked yes)）
  const all = [...items.filter((it) => it.kind === 'group'), ...host.leaves(items)];
  const nodes = [...new Set(all.map((it) => it.node))].filter((n) => isItemLocked(n) !== on);
  if (!nodes.length) return;
  host.edit(on ? 'Lock' : 'Unlock', nodes, () => {
    for (const n of nodes) setItemLocked(n, on);
  });
}

// ── Duplicate ─────────────────────────────────────────────────────────

/**
 * Duplicate（Ctrl+D）：每個選取的頂層物件複製一份（全部 uuid 換新，封裝保留原編號，rec-pcb26 dup：P1 的複本仍是 P1），
 * 複本成為選取並開始移動（游標的位移就是複本的位移）。回傳複本（呼叫端開始移動）。
 */
export function duplicateNodes(host: PlacementHost): { nodes: SList[]; selected: SList[] } {
  const items = host.tops();
  if (!items.length) return { nodes: [], selected: [] };
  const nodes: SList[] = [];
  const selected: SList[] = [];
  const idx = host.groups();
  for (const it of items) {
    if (it.kind === 'group') {
      // 群組：成員各複製一份，再組成新群組（rec-pcb29 grpdup），選取的是新群組
      const t = cloneGroupTree(idx, it.node, (n) => cloneWithNewUuids(n));
      nodes.push(...t.nodes);
      selected.push(t.group);
    } else {
      const c = cloneWithNewUuids(it.node);
      nodes.push(c);
      selected.push(c);
    }
  }
  host.transaction('Duplicate', (t) => t.insert(nodes));
  return { nodes, selected };
}

// ── Swap ──────────────────────────────────────────────────────────────

/** 物件的擺放（封裝：位置、角度、面；其他物件：位置）。 */
function placementOf(n: SList, ctx: EditCtx): Placement | undefined {
  if (n.head === 'footprint') return footprintPlacement(n);
  const at = itemPosition(n, ctx);
  return at ? { at, deg: 0, back: false } : undefined;
}

/**
 * 把物件放到 `to`：封裝換面時先在原地上下翻面（與 pcbnew 的 Flip TOP_BOTTOM 相同：局部座標 y 反向、文字角度 θ → 180−θ），
 * 再直接設成目標角度（文字不折回，rotate 的 rigid）、移到目標位置。其他物件只換位置（推定）。
 */
function placeAt(n: SList, to: Placement, ctx: EditCtx): void {
  if (n.head === 'footprint') {
    let cur = footprintPlacement(n);
    if (cur.back !== to.back) {
      transformItem(n, { k: 'flip', c: cur.at, dir: 'tb' }, ctx);
      normalizeAfterEdit(n);
      cur = footprintPlacement(n);
    }
    const rot = ((((to.deg - cur.deg) % 360) + 540) % 360) - 180;
    if (rot) {
      transformItem(n, { k: 'rotate', c: cur.at, deg: rot, rigid: true }, ctx);
      normalizeAfterEdit(n);
    }
  }
  const from = placementOf(n, ctx)?.at;
  if (!from) return;
  const d = { x: to.at.x - from.x, y: to.at.y - from.y };
  if (d.x || d.y) transformItem(n, { k: 'move', d }, ctx);
}

/**
 * Swap（Alt+S）：結果是第 i 個物件拿第 i+1 個的擺放、最後一個拿第一個的（rec-pcb28 swap3：框選 P1、P2、B1 → P1 到 P2 的位置、
 * P2 到 B1 的、B1 到 P1 的）。KiCad 的做法是第一個物件依序和
 * 最後一個、倒數第二個……第二個兩兩交換（rec-pcb28 swap3：P1 先換到 B1 的背面 30° 再換到 P2 的正面 90°，所以它的 fp_rect
 * 經過翻面與 30° 旋轉變成 fp_poly，角點順序也與兩次翻面相同）。兩兩交換時封裝連同角度與面一起換（swap：B1 從背面 30° 換到
 * 正面 90°，參考編號 (0 −1.8 30) → (0 1.8 270)；P2 (0 −2.2 90) → (0 2.2 210)）。
 */
export function swap(host: PlacementHost): void {
  const items = host.tops();
  if (items.length < 2) return;
  const ctx = host.ectx();
  if (items.some((it) => !placementOf(it.node, ctx))) return;
  host.edit('Swap', items.map((it) => it.node), () => {
    const first = items[0]!.node;
    for (let k = items.length - 1; k >= 1; k--) {
      const other = items[k]!.node;
      const a = placementOf(first, ctx)!;
      const b = placementOf(other, ctx)!;
      placeAt(first, b, ctx);
      placeAt(other, a, ctx);
    }
  });
}

// ── Pack and Move ─────────────────────────────────────────────────────

/**
 * Pack and Move（P）的排列：選取的封裝依 packLayout 排好，整塊的左上角放在原本選取範圍（圖形與焊盤、不含文字）的左上角，
 * 與游標和選取順序無關（rec-pcb29 packb／packc／packd：游標在 (96, 108) 或 (110.5, 92.5)、選取順序不同，結果都相同；
 * packe 只選兩個也一樣）。回傳每個封裝的位移（nm）與開始移動時的參考點：排好之後離游標最近的放置點或焊盤中心
 * （rec-pcb29 packb-live／packc-live：KiCad 把游標移到 P1 的放置點 (98.26, 106.889)／B1 焊盤 2 (100.1601, 103.5)；
 * rec-pcb28 pack：游標移回 (100, 100) 後 B1 的焊盤 2 吸附在 (100, 100)）。
 */
export function packPlan(items: readonly Pickable[], cursor: Pt): { deltas: Pt[]; anchor: Pt } | undefined {
  const fps = items.filter((it) => it.node.head === 'footprint');
  if (!fps.length) return undefined;
  const boxes = fps.map((it) => footprintBox(it.node));
  const rel = packLayout(boxes);
  const origin = { x: Math.min(...boxes.map((b) => b.minX)), y: Math.min(...boxes.map((b) => b.minY)) };
  const deltas = boxes.map((b, i) => ({ x: origin.x + rel[i]!.x - b.minX, y: origin.y + rel[i]!.y - b.minY }));
  let anchor: Pt | undefined;
  let bestD = Infinity;
  fps.forEach((it, i) => {
    for (const a of footprintAnchors(it.node)) {
      const p = { x: a.x + deltas[i]!.x, y: a.y + deltas[i]!.y };
      const d = Math.hypot(p.x - cursor.x, p.y - cursor.y);
      if (d < bestD) {
        bestD = d;
        anchor = p;
      }
    }
  });
  return anchor ? { deltas, anchor } : undefined;
}
