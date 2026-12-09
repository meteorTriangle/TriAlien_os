// 封裝編輯器的選取與編輯控制（D14-3）：點選、框選、拖曳移動、旋轉／翻面／鏡射、刪除、複製貼上、復原重做。
// 滑鼠與鍵盤的細節（修飾鍵、框選方向、貼上定位）依 KiCad 10.0.8 實測；實測不到的地方在 DECISIONS 裡有列。
import { EdaEditor, SList, Sym, buildPad, round6, fpText, gArc, gCircle, gLine, gPoly, gRect, newUuid, parse, serialize, sym, type FootprintDoc, type Node, type Vec2 } from '@webos/eda-core';
import {
  flipItems,
  flipPivot,
  mirrorPivot,
  inBox,
  itemBBox,
  itemPivot,
  listItems,
  mirrorItems,
  pickAt,
  rotateItems,
  selectionPivot,
  translateItems,
  type FpItem,
  type MirrorAxis,
  type View,
} from '@webos/fp-editor';
import { readClipboardText, writeClipboardText } from '@webos/kicad-ui';
import {
  arcPoints3,
  lineWidthFor,
  nextPadNumber,
  layerClassOf,
  polyClosingBend,
  polyLeader,
  samePoint,
  simplifyClosed,
  snap45,
  guideSnap,
  snapSweep45,
  stepSweep,
  type GraphicDefaults,
} from './draw';

/** 繪圖工具（左側工具列：焊盤、線、弧、矩形、圓、多邊形、文字）。 */
export type DrawTool = 'pad' | 'line' | 'arc' | 'rect' | 'circle' | 'poly' | 'text';

/** 文字對話框的回傳（Footprint Text Properties）。 */
export interface TextSpec {
  text: string;
  layer: string;
  knockout: boolean;
  keepUpright: boolean;
  bold: boolean;
  italic: boolean;
  font: string;
  /** `left`／`center`／`right`。 */
  halign: string;
  /** `top`／`center`／`bottom`。 */
  valign: string;
  mirror: boolean;
  width: number;
  height: number;
  thickness: number;
  at: Vec2;
  angle: number;
}

export interface Mods {
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

export interface ControllerEnv {
  doc(): FootprintDoc;
  view(): View;
  size(): { w: number; h: number };
  /** 目前格點（mm）。 */
  grid(): number;
  /** 格點原點（Edit › Grid Origin…；預設 0,0）。 */
  gridOrigin?(): Vec2;
  /** 吸附格點（Display Options › Snap to grid：Never，或 When grid shown 而格點隱藏時是 false）。 */
  snapOn?(): boolean;
  /** 選取篩選器與圖層可見性：這個物件現在能不能被選到。 */
  accepts(it: FpItem): boolean;
  /** 文件內容、選取、預覽（拖曳或繪圖中）或目前的工具變了。 */
  changed(what: 'doc' | 'selection' | 'preview' | 'tool'): void;
  status(text: string): void;
  /** 目前作用中的圖層（畫新圖形的層）。 */
  activeLayer(): string;
  /** Preferences › Graphics Defaults。 */
  graphicDefaults(): GraphicDefaults;
  /** Editing Options 的「Constrain actions to H, V, 45 degrees」；Shift 反轉。 */
  constrain(): boolean;
  /** Editing Options 的「Step for rotate commands」（度）。 */
  rotateStep(): number;
  /** 文字工具：開 Footprint Text Properties 對話框；取消回傳 null。 */
  requestText(initial: TextSpec): Promise<TextSpec | null>;
}

type Mode =
  | { k: 'idle' }
  | { k: 'press'; sx: number; sy: number; w: Vec2; hit: FpItem | undefined; mods: Mods }
  | { k: 'box'; a: Vec2; b: Vec2; mods: Mods }
  | { k: 'move'; ref: Vec2; from: Vec2; nodes: SList[]; saved: Node[][]; delta: Vec2; place: boolean; drag?: { origin: Vec2; anchor: Vec2 } };

/** 繪圖工具的進行中狀態：`pts` 是已定下的點（線與矩形、圓只有起點；弧是圓心與起點；多邊形是全部頂點）。 */
interface DrawState {
  tool: DrawTool;
  pts: Vec2[];
  /** 弧：游標繞圓心累計的角度與上一次的游標角度。 */
  sweep: number;
  lastAngle: number;
  /** 弧：游標還沒離開起點方向（掃角仍是 0），第一次真正移動要套「大跳躍」規則。 */
  armed?: boolean;
  /** 焊盤：上一個放下的編號。 */
  lastPad?: string;
  /** 文字：對話框開著。 */
  waiting?: boolean;
  /** 多邊形：每次點擊加入的頂點數（BackSpace 一次刪掉一次點擊，含它的折點）。 */
  counts: number[];
}

/** 按住拖曳要移動超過這個距離才算拖曳（實測 10.0.8：19 px 還沒動，22 px 已開始）。 */
const DRAG_PX = 20;
/** 拖曳時吸附導引線的距離（畫面像素）；實測在 32 px 與 37 px 之間。 */
const GUIDE_PX = 35;
/** 點選的容許距離（螢幕像素）。 */
const PICK_PX = 5;

const snapshot = (n: SList): Node[] => n.clone().items;
function restore(n: SList, items: Node[]): void {
  n.items.splice(0, n.items.length, ...items.map((x) => (x instanceof SList ? x.clone() : x)));
}

/** 新增節點的位置：焊盤與圖形放在同類之後，`embedded_fonts`／`model` 之前（與 `FootprintDoc` 的 `put` 相同）。 */
export const ORDER = ['fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve', 'fp_text', 'pad', 'zone'];
export const TAIL = ['embedded_fonts', 'model'];

/** 可複製的節點種類。 */
const COPYABLE = new Set(['pad', 'fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve', 'fp_text', 'fp_text_box']);

export class FpController {
  editor: EdaEditor;
  readonly selection = new Set<SList>();
  private mode: Mode = { k: 'idle' };
  private clip: string | null = null;
  private cursor: Vec2 = { x: 0, y: 0 };
  private mods: Mods = { shift: false, ctrl: false, alt: false };
  private tool: DrawState | null = null;

  constructor(private env: ControllerEnv) {
    this.editor = new EdaEditor(env.doc());
  }

  /** 換了文件（開檔、精靈、新建）：重建編輯器與歷史。 */
  reset(): void {
    this.editor = new EdaEditor(this.env.doc());
    this.selection.clear();
    this.mode = { k: 'idle' };
    this.tool = null;
  }

  // ───────────── 物件與選取 ─────────────

  private items(): FpItem[] {
    return listItems(this.env.doc().shape());
  }

  /** 目前選取的物件（重新從文件取得，座標是最新的）。 */
  selected(): FpItem[] {
    return this.items().filter((it) => this.selection.has(it.node));
  }

  private setSelection(nodes: Iterable<SList>): void {
    this.selection.clear();
    for (const n of nodes) this.selection.add(n);
    this.env.changed('selection');
  }

  selectAll(): void {
    this.setSelection(this.items().filter((it) => this.env.accepts(it)).map((it) => it.node));
  }

  unselectAll(): void {
    if (this.selection.size === 0) return;
    this.setSelection([]);
  }

  /** 螢幕座標 → 世界座標。 */
  private world(sx: number, sy: number): Vec2 {
    const v = this.env.view();
    const { w, h } = this.env.size();
    return { x: v.cx + (sx - w / 2) / v.scale, y: v.cy + (sy - h / 2) / v.scale };
  }

  private snap(p: Vec2): Vec2 {
    if (this.env.snapOn && !this.env.snapOn()) return p;
    const g = this.env.grid();
    const o = this.env.gridOrigin?.() ?? { x: 0, y: 0 };
    return g > 0 ? { x: o.x + Math.round((p.x - o.x) / g) * g, y: o.y + Math.round((p.y - o.y) / g) * g } : p;
  }

  // ───────────── 點一個位置（Place › Grid Origin） ─────────────

  private pick: ((p: Vec2) => void) | null = null;

  /** 下一次點擊（對齊格點）交給 `fn`；Esc 取消。 */
  pickPoint(fn: (p: Vec2) => void): void {
    if (this.tool) this.endTool();
    this.pick = fn;
  }

  get picking(): boolean {
    return this.pick !== null;
  }

  /** 游標（格點上）的世界座標，狀態列與預覽用。 */
  snappedCursor(): Vec2 {
    return this.snap(this.cursor);
  }

  private pickable(): FpItem[] {
    return this.items().filter((it) => this.env.accepts(it));
  }

  /** Add Pad 用的主焊盤（KiCad 的 m_Pad_Master；Edit › Default Pad Properties… 修改）。 */
  masterPad: SList = buildPad({ number: '1', type: 'thru_hole', shape: 'roundrect', at: { x: 0, y: 0 }, size: { x: 1.27, y: 1.27 }, drill: 0.8, roundrectRatio: 0.15 });

  /** 雙擊：游標下的物件（選取它）；沒有物件回傳 undefined。工具使用中不處理。 */
  itemAt(sx: number, sy: number): FpItem | undefined {
    if (this.tool || this.renum || this.mode.k !== 'idle') return undefined;
    const hit = pickAt(this.pickable(), this.world(sx, sy), PICK_PX / this.env.view().scale, () => true)[0];
    if (hit && !(this.selection.size === 1 && this.selection.has(hit.node))) this.setSelection([hit.node]);
    return hit;
  }

  // ───────────── Renumber Pads（KiCad PAD_TOOL::EnumeratePads） ─────────────

  private renum: { next: number; step: number; prefix: string; stored: number[]; old: Map<SList, { value: number; was: string }>; order: SList[]; drag: Vec2 | null } | null = null;

  get renumbering(): boolean {
    return this.renum !== null;
  }

  /** Edit › Renumber Pads… 按 OK 之後：依序點焊盤（或按住拖過去）給新編號。 */
  beginRenumber(first: number, step: number, prefix: string): void {
    if (this.tool) this.endTool();
    this.mode = { k: 'idle' };
    this.selection.clear();
    this.renum = { next: first, step, prefix, stored: [], old: new Map(), order: [], drag: null };
    this.env.changed('selection');
  }

  /** 游標旁的提示（KiCad 的 status popup）。 */
  renumberHint(): string | null {
    const r = this.renum;
    if (!r) return null;
    return `Click on pad ${r.prefix}${r.stored[0] ?? r.next}\nPress <esc> to cancel all; double-click to finish`;
  }

  /** 點到（或拖過）的焊盤：第一次給下一個編號；已重新編號的再點一次還原，空出來的編號下次優先使用。 */
  private renumberAt(w: Vec2, click: boolean): void {
    const r = this.renum!;
    const pads = this.items().filter((it) => it.kind === 'pad' && it.node.argText(1) !== 'np_thru_hole');
    const hit = pickAt(pads, w, PICK_PX / this.env.view().scale, () => true)[0];
    if (!hit) return;
    const n = hit.node;
    const prev = r.old.get(n);
    if (!prev) {
      const fromStored = r.stored.length > 0;
      const value = fromStored ? r.stored.shift()! : r.next;
      if (!fromStored) r.next += r.step;
      r.old.set(n, { value, was: n.argText(0) ?? '' });
      r.order.push(n);
      n.items[1] = `${r.prefix}${value}`;
      this.selection.add(n);
    } else if (click) {
      n.items[1] = prev.was;
      r.stored.push(prev.value);
      r.stored.sort((a, b) => a - b);
      r.old.delete(n);
      r.order = r.order.filter((x) => x !== n);
      this.selection.delete(n);
    } else return;
    this.env.changed('selection');
    this.env.changed('preview');
  }

  /** 雙擊：完成，整批是一步復原「Renumber pads」。 */
  finishRenumber(): void {
    const r = this.renum;
    if (!r) return;
    this.renum = null;
    const nodes = r.order;
    if (nodes.length) {
      const now = nodes.map((n) => n.argText(0) ?? '');
      nodes.forEach((n) => (n.items[1] = r.old.get(n)!.was));
      this.editor.edit('Renumber pads', nodes, () => nodes.forEach((n, i) => (n.items[1] = now[i]!)));
    }
    this.selection.clear();
    this.env.changed('selection');
    this.env.changed('doc');
  }

  /** Esc：全部取消，編號還原。 */
  cancelRenumber(): void {
    const r = this.renum;
    if (!r) return;
    this.renum = null;
    for (const [n, o] of r.old) n.items[1] = o.was;
    this.selection.clear();
    this.env.changed('selection');
    this.env.changed('preview');
  }

  // ───────────── 滑鼠 ─────────────

  get busy(): boolean {
    return this.mode.k !== 'idle';
  }

  get moving(): boolean {
    return this.mode.k === 'move';
  }

  /** 移動中的節點的種類（Grid Overrides 用）；沒在移動時是空陣列。 */
  get movingHeads(): string[] {
    return this.mode.k === 'move' ? this.mode.nodes.map((n) => n.head) : [];
  }

  pointerDown(sx: number, sy: number, mods: Mods): void {
    const v = this.env.view();
    const w = this.world(sx, sy);
    this.cursor = w;
    this.mods = mods;
    if (this.mode.k === 'move' && this.mode.place) {
      this.commitMove();
      return;
    }
    if (this.pick) {
      const fn = this.pick;
      this.pick = null;
      fn(this.snap(w));
      return;
    }
    if (this.renum) {
      this.renum.drag = w;
      this.renumberAt(w, true);
      return;
    }
    if (this.tool) {
      void this.toolClick();
      return;
    }
    const hits = pickAt(this.pickable(), w, PICK_PX / v.scale, () => true);
    this.mode = { k: 'press', sx, sy, w, hit: hits[0], mods };
  }

  pointerMove(sx: number, sy: number, mods?: Mods): void {
    const w = this.world(sx, sy);
    this.cursor = w;
    if (mods) this.mods = mods;
    // 工具進行中放下的文字（跟著游標走）要先處理，不然工具的預覽會把移動吃掉
    if (this.mode.k === 'move' && this.mode.place) {
      this.updateMove();
      return;
    }
    if (this.renum) {
      if (this.renum.drag && Math.hypot(w.x - this.renum.drag.x, w.y - this.renum.drag.y) * this.env.view().scale >= DRAG_PX) this.renumberAt(w, false);
      this.env.changed('preview');
      return;
    }
    if (this.tool) {
      this.trackSweep();
      if (this.tool.pts.length > 0) this.env.changed('preview');
      return;
    }
    const m = this.mode;
    if (m.k === 'press') {
      if (Math.hypot(sx - m.sx, sy - m.sy) < DRAG_PX) return;
      if (m.hit && this.selection.has(m.hit.node)) {
        // 已選取的物件：拖曳 = 移動，以被抓住的物件錨點為準
        this.beginMove(m.w, false, this.movableNodes(), { origin: m.w, anchor: itemPivot(m.hit) });
      } else {
        // 沒選取的物件按住拖曳是框選（實測：第三輪焊盤沒有移動）
        this.mode = { k: 'box', a: m.w, b: w, mods: m.mods };
        this.env.changed('preview');
      }
    } else if (m.k === 'box') {
      m.b = w;
      this.env.changed('preview');
    } else if (m.k === 'move') {
      this.updateMove();
    }
  }

  pointerUp(): void {
    if (this.renum) {
      this.renum.drag = null;
      return;
    }
    const m = this.mode;
    if (m.k === 'press') {
      this.mode = { k: 'idle' };
      this.click(m.hit, m.mods);
    } else if (m.k === 'box') {
      this.mode = { k: 'idle' };
      this.finishBox(m);
    } else if (m.k === 'move' && !m.place) {
      this.commitMove();
    }
  }

  /** 單擊：依修飾鍵更新選取。 */
  private click(hit: FpItem | undefined, mods: Mods): void {
    if (!hit) {
      if (!mods.shift && !mods.ctrl) this.unselectAll();
      return;
    }
    const n = hit.node;
    if (mods.ctrl && mods.shift) this.selection.delete(n);
    else if (mods.ctrl) this.selection.has(n) ? this.selection.delete(n) : this.selection.add(n);
    else if (mods.shift) this.selection.add(n);
    else {
      this.selection.clear();
      this.selection.add(n);
    }
    this.env.changed('selection');
  }

  private finishBox(m: Extract<Mode, { k: 'box' }>): void {
    const box = { minX: Math.min(m.a.x, m.b.x), minY: Math.min(m.a.y, m.b.y), maxX: Math.max(m.a.x, m.b.x), maxY: Math.max(m.a.y, m.b.y) };
    const mode = m.b.x >= m.a.x ? 'inside' : 'touch';
    const found = this.pickable().filter((it) => inBox(it, box, mode)).map((it) => it.node);
    if (m.mods.ctrl && m.mods.shift) for (const n of found) this.selection.delete(n);
    else if (m.mods.shift || m.mods.ctrl) for (const n of found) this.selection.add(n);
    else {
      this.selection.clear();
      for (const n of found) this.selection.add(n);
    }
    this.env.changed('selection');
  }

  /** 拖曳移動時導引線的原點（按下的那一點）；沒有拖曳或 45° 限制關掉時為 null。畫面疊圖用。 */
  guideOrigin(): Vec2 | null {
    const m = this.mode;
    return m.k === 'move' && m.drag && this.env.constrain() ? m.drag.origin : null;
  }

  /** 正在框選時的矩形（世界座標）與方向，畫面疊圖用。 */
  boxOverlay(): { box: { minX: number; minY: number; maxX: number; maxY: number }; touch: boolean } | null {
    const m = this.mode;
    if (m.k !== 'box') return null;
    return { box: { minX: Math.min(m.a.x, m.b.x), minY: Math.min(m.a.y, m.b.y), maxX: Math.max(m.a.x, m.b.x), maxY: Math.max(m.a.y, m.b.y) }, touch: m.b.x < m.a.x };
  }

  // ───────────── 移動 ─────────────

  private movableNodes(): SList[] {
    return this.selected().map((it) => it.node);
  }

  private beginMove(from: Vec2, place: boolean, nodes: SList[] = this.movableNodes(), drag?: { origin: Vec2; anchor: Vec2 }): void {
    if (nodes.length === 0) return;
    const items = this.items().filter((it) => nodes.includes(it.node));
    const ref = selectionPivot(items, this.env.grid());
    this.mode = { k: 'move', ref, from: this.snap(from), nodes, saved: nodes.map(snapshot), delta: { x: 0, y: 0 }, place, ...(drag ? { drag } : {}) };
    this.env.changed('preview');
  }

  /** `M`：選取的物件跟著游標走，按一下放下。 */
  startMove(): void {
    if (this.selection.size === 0) return this.env.status('沒有選取物件可以移動');
    this.beginMove(this.cursor, true);
  }

  private updateMove(): void {
    const m = this.mode;
    if (m.k !== 'move') return;
    let d: Vec2;
    if (m.drag) {
      // 拖曳：游標先吸到導引線（Editing Options 的 45° 限制開著時），再吸附格點；被抓住的錨點移到那裡
      const v = this.env.view();
      const c = this.env.constrain() ? guideSnap(m.drag.origin, this.cursor, GUIDE_PX / v.scale) : this.cursor;
      const t = this.snap(c);
      d = { x: t.x - m.drag.anchor.x, y: t.y - m.drag.anchor.y };
    } else {
      const cur = this.snap(this.cursor);
      d = { x: cur.x - m.from.x, y: cur.y - m.from.y };
    }
    m.delta = d;
    m.nodes.forEach((n, i) => restore(n, m.saved[i]!));
    translateItems(this.items().filter((it) => m.nodes.includes(it.node)), d.x, d.y);
    this.env.changed('preview');
  }

  private commitMove(): void {
    const m = this.mode;
    if (m.k !== 'move') return;
    this.mode = { k: 'idle' };
    const d = m.delta;
    const move = (): void => translateItems(this.items().filter((it) => m.nodes.includes(it.node)), d.x, d.y);
    m.nodes.forEach((n, i) => restore(n, m.saved[i]!));
    if (m.place) {
      // 貼上／複製：插入與放下合成一步復原（交易在 placeNew 開啟）
      move();
      this.editor.history.commit();
    } else if (d.x !== 0 || d.y !== 0) {
      this.editor.edit('move', m.nodes, move);
    }
    this.env.changed('doc');
  }

  /** Esc：取消進行中的操作（移動、框選），否則清除選取。 */
  cancel(): void {
    if (this.pick) {
      this.pick = null;
      return;
    }
    if (this.renum) return this.cancelRenumber();
    const m = this.mode;
    if (this.tool && m.k === 'idle') {
      // 進行中的圖形先取消，再按一次才離開工具
      if (this.tool.pts.length > 0) {
        this.tool.pts = [];
        this.tool.counts = [];
        this.tool.sweep = 0;
        this.env.changed('preview');
      } else this.endTool();
      return;
    }
    if (m.k === 'move') {
      m.nodes.forEach((n, i) => restore(n, m.saved[i]!));
      this.mode = { k: 'idle' };
      if (m.place) {
        this.editor.history.rollback();
        this.selection.clear();
        this.env.changed('selection');
      }
      this.env.changed('doc');
    } else if (m.k !== 'idle') {
      this.mode = { k: 'idle' };
      this.env.changed('preview');
    } else {
      this.unselectAll();
    }
  }

  // ───────────── 繪圖工具 ─────────────

  get activeTool(): DrawTool | null {
    return this.tool?.tool ?? null;
  }

  /**
   * 啟動繪圖工具。工具列按鈕：等第一次點擊才定起點；熱鍵：從游標目前的位置立刻開始
   * （實測：按 Ctrl+Shift+L 之後第一次點擊是線的終點）。
   */
  startTool(tool: DrawTool, fromHotkey = false): void {
    this.unselectAll();
    this.mode = { k: 'idle' };
    this.tool = { tool, pts: [], sweep: 0, lastAngle: 0, counts: [] };
    if (fromHotkey && tool !== 'pad' && tool !== 'text') this.tool.pts = [this.snap(this.cursor)];
    this.env.changed('tool');
    this.env.changed('preview');
    // 文字：熱鍵立刻在游標處開對話框（實測 d-text4）；工具列要等第一次點擊
    if (fromHotkey && tool === 'text') void this.openText(this.tool, this.snap(this.cursor));
  }

  endTool(): void {
    if (!this.tool) return;
    this.tool = null;
    this.env.changed('tool');
    this.env.changed('preview');
  }

  /** 熱鍵 End：結束多邊形（封閉）。 */
  closeOutline(): void {
    const t = this.tool;
    if (t?.tool === 'poly' && t.pts.length > 0) this.finishPoly();
  }

  /** BackSpace：多邊形刪掉最近一次點擊加入的頂點（含它的折點）；刪到沒有點就等於取消這個多邊形（實測 d-poly-bs）。 */
  deleteLastPoint(): void {
    const t = this.tool;
    if (t?.tool !== 'poly' || t.counts.length === 0) return;
    const n = t.counts.pop()!;
    t.pts.splice(t.pts.length - n, n);
    this.env.changed('preview');
  }

  /** 弧實際的掃角：約束狀態（未按 Ctrl）時吸到 45° 的倍數（第九輪實測）。 */
  private arcSweep(): number {
    const t = this.tool!;
    return this.env.constrain() && !this.mods.ctrl ? snapSweep45(t.sweep) : t.sweep;
  }

  /** 工具列：弧的角度累計要在游標移動時追蹤（`stepSweep`）。 */
  private trackSweep(): void {
    const t = this.tool;
    if (t?.tool !== 'arc' || t.pts.length < 2) return;
    const r = stepSweep(t.pts[0]!, this.snap(this.cursor), t.lastAngle, t.sweep);
    t.lastAngle = r.angle;
    t.sweep = r.sweep;
    // 第一次移動就跳到 ≥ 90°（吸附後）的正向角度時，KiCad 走另一側（實測 a-j72、d-arc4/5/6：+90° 存成 −270°，
    // 45° 以內仍是正向）；之後每一步的累計不受影響
    if (t.armed && Math.abs(t.sweep) > 1e-9) {
      t.armed = false;
      const first = this.env.constrain() && !this.mods.ctrl ? snapSweep45(t.sweep) : t.sweep;
      if (t.sweep > 0 && first >= Math.PI / 2 - 1e-9) t.sweep -= 2 * Math.PI;
    }
    this.env.changed('preview');
  }

  /**
   * 角度約束後的游標：線在「約束」狀態下鎖 45°。實測（d-line-shift／d-line-ctrl／d-line-cs）：
   * Shift 沒有作用；按住 Ctrl（含 Ctrl+Shift）就是自由游標——不鎖角度、也不吸格點。
   */
  private constrained(from: Vec2): Vec2 {
    if (this.mods.ctrl) return this.cursor;
    const c = this.snap(this.cursor);
    return this.env.constrain() ? snap45(from, c) : c;
  }

  /** 矩形的對角點：Ctrl 變正方形（邊長取較長的一邊）且不吸格點（d-rect-ctrl）；Shift 沒有作用（d-rect-shift）。 */
  private rectEnd(a: Vec2): Vec2 {
    if (!this.mods.ctrl) return this.snap(this.cursor);
    const c = this.cursor;
    const side = Math.max(Math.abs(c.x - a.x), Math.abs(c.y - a.y));
    return { x: a.x + (c.x < a.x ? -side : side), y: a.y + (c.y < a.y ? -side : side) };
  }

  private layerOf(): string {
    return this.env.activeLayer();
  }

  private add(node: SList, label: string): void {
    this.editor.history.begin(label);
    this.editor.addTop(node, ORDER, TAIL);
    this.editor.history.commit();
    this.env.changed('doc');
  }

  private async toolClick(): Promise<void> {
    const t = this.tool;
    if (!t || t.waiting) return;
    const layer = this.layerOf();
    const d = this.env.graphicDefaults();
    const width = lineWidthFor(layer, d);
    const p = this.snap(this.cursor);
    switch (t.tool) {
      case 'line': {
        if (t.pts.length === 0) {
          t.pts = [p];
          break;
        }
        const start = t.pts[0]!;
        const end = this.constrained(start);
        if (samePoint(start, end)) {
          // 在起點再按一次（雙擊）：結束這一串線
          t.pts = [];
          break;
        }
        this.add(gLine('fp_', start, end, { layer, width, lineType: 'default' }), 'draw line');
        t.pts = [end];
        break;
      }
      case 'rect':
      case 'circle': {
        if (t.pts.length === 0) {
          t.pts = [p];
          break;
        }
        const a = t.pts[0]!;
        const q = t.tool === 'rect' ? this.rectEnd(a) : p;
        if (samePoint(a, q)) break;
        this.add(t.tool === 'rect' ? gRect('fp_', a, q, { layer, width, lineType: 'default' }) : gCircle('fp_', a, q, { layer, width, lineType: 'default' }), `draw ${t.tool === 'rect' ? 'rectangle' : 'circle'}`);
        t.pts = [];
        break;
      }
      case 'arc': {
        if (t.pts.length === 0) {
          t.pts = [p];
        } else if (t.pts.length === 1) {
          if (samePoint(t.pts[0]!, p)) break;
          t.pts = [t.pts[0]!, p];
          t.lastAngle = Math.atan2(p.y - t.pts[0]!.y, p.x - t.pts[0]!.x);
          t.sweep = 0;
          t.armed = true;
        } else {
          this.trackSweep();
          const sweep = this.arcSweep();
          if (Math.abs(sweep) < 1e-6) break;
          const a = arcPoints3(t.pts[0]!, t.pts[1]!, sweep);
          this.add(gArc('fp_', a.start, a.mid, a.end, { layer, width, lineType: 'default' }), 'draw arc');
          t.pts = [];
          t.sweep = 0;
        }
        break;
      }
      case 'poly': {
        if (t.pts.length === 0) {
          t.pts = [p];
          t.counts = [1];
          break;
        }
        const last = t.pts[t.pts.length - 1]!;
        if (samePoint(last, p)) {
          // 在最後一點再按一次（雙擊）：封閉並完成
          this.finishPoly();
          break;
        }
        const add = this.polyAdd(p);
        t.pts.push(...add);
        t.counts.push(add.length);
        break;
      }
      case 'pad': {
        const used = new Set(this.env.doc().padNodes().map((n) => n.argText(0) ?? ''));
        const number = nextPadNumber(t.lastPad, used);
        t.lastPad = number;
        // Default Pad Properties（Edit 選單）設定的主焊盤：複製一份、換編號與位置
        const pad = this.masterPad.clone();
        pad.items[1] = pad.argText(1) === 'np_thru_hole' || (pad.argText(1) === 'smd' && !pad.child('layers')?.atoms().some((a) => String(a instanceof Sym ? a.text : a).endsWith('.Cu'))) ? '' : number;
        pad.set('at', [round6(p.x), round6(p.y), ...(pad.child('at')?.items.slice(3) ?? [])]);
        const u = pad.child('uuid');
        if (u) u.items[1] = newUuid();
        this.add(pad, 'add pad');
        break;
      }
      case 'text':
        await this.openText(t, p);
        break;
    }
    this.env.changed('preview');
  }

  /** 文字工具：開 Footprint Text Properties 對話框（預設值依作用中的層類別），按 OK 後文字跟著游標走。 */
  private async openText(t: DrawState, p: Vec2): Promise<void> {
    if (t.waiting) return;
    const layer = this.layerOf();
    const c = this.env.graphicDefaults().classes[layerClassOf(layer)];
    t.waiting = true;
    let r: TextSpec | null = null;
    try {
      r = await this.env.requestText({
        text: '',
        layer,
        knockout: false,
        keepUpright: false,
        bold: Math.abs(c.textThickness - c.textWidth / 5) < 1e-9,
        italic: c.italic,
        font: 'KiCad Font',
        halign: 'left',
        valign: 'bottom',
        mirror: layer.startsWith('B.'),
        width: c.textWidth,
        height: c.textHeight,
        thickness: c.textThickness,
        at: p,
        angle: 0,
      });
    } finally {
      t.waiting = false;
    }
    if (r && r.text !== '' && this.tool === t) this.placeText(r);
  }

  /** 多邊形下一個要加入的頂點（45° 約束時含折點）。 */
  private polyAdd(p: Vec2): Vec2[] {
    const t = this.tool!;
    const last = t.pts[t.pts.length - 1]!;
    const prev = t.pts.length > 1 ? t.pts[t.pts.length - 2] : undefined;
    return this.env.constrain() ? polyLeader(prev, last, p) : [p];
  }

  private finishPoly(): void {
    const t = this.tool;
    if (!t || t.pts.length === 0) return;
    const layer = this.layerOf();
    const pts = [...t.pts];
    pts.push(...(this.env.constrain() ? polyClosingBend(pts[pts.length - 2], pts[pts.length - 1]!, pts[0]!) : []));
    const clean = simplifyClosed(pts);
    t.pts = [];
    t.counts = [];
    if (clean.length >= 3) this.add(gPoly('fp_', clean, { layer, width: lineWidthFor(layer, this.env.graphicDefaults()), lineType: 'solid', filled: true }), 'draw polygon');
    this.env.changed('preview');
  }

  /** 文字對話框按 OK 之後：文字跟著游標走，再按一下放下（和貼上同一套流程）。 */
  private placeText(r: TextSpec): void {
    const node = fpText({ text: r.text, at: r.at, angle: r.angle, layer: r.layer, size: r.width, thickness: r.thickness, mirror: r.mirror, justify: [r.halign === 'center' ? '' : r.halign, r.valign === 'center' ? '' : r.valign].filter(Boolean) });
    const font = node.child('effects')?.child('font');
    if (font) {
      // (size 高 寬)
      const size = font.child('size');
      if (size) size.items[1] = r.height;
      if (r.bold) font.push(new SList([sym('bold'), sym('yes')]));
      if (r.italic) font.push(new SList([sym('italic'), sym('yes')]));
    }
    // 順序照 KiCad：(at) (unlocked yes) (layer "…" knockout) …；Keep upright 關掉就是 unlocked
    const at = node.child('at');
    if (at && !r.keepUpright) node.items.splice(node.items.indexOf(at) + 1, 0, new SList([sym('unlocked'), sym('yes')]));
    if (r.knockout) node.child('layer')?.push(sym('knockout'));
    this.placeNew([node]);
  }

  /** 進行中的圖形預覽（臨時節點，不在文件裡）：畫面疊圖用。 */
  previewNodes(): SList[] {
    const t = this.tool;
    if (!t || t.pts.length === 0) return [];
    const layer = this.layerOf();
    const width = lineWidthFor(layer, this.env.graphicDefaults());
    const style = { layer, width, lineType: 'default', uuid: false } as const;
    const cur = this.snap(this.cursor);
    switch (t.tool) {
      case 'line':
        return [gLine('fp_', t.pts[0]!, this.constrained(t.pts[0]!), style)];
      case 'rect':
        return [gRect('fp_', t.pts[0]!, this.rectEnd(t.pts[0]!), style)];
      case 'circle':
        return [gCircle('fp_', t.pts[0]!, cur, style)];
      case 'arc': {
        if (t.pts.length < 2) return [gLine('fp_', t.pts[0]!, cur, { ...style, layer: 'Dwgs.User', width: 0.05 })];
        const a = arcPoints3(t.pts[0]!, t.pts[1]!, this.arcSweep());
        return [gArc('fp_', a.start, a.mid, a.end, style), gLine('fp_', t.pts[0]!, t.pts[1]!, { ...style, width: 0.05 })];
      }
      case 'poly': {
        const pts = [...t.pts, ...this.polyAdd(cur)];
        const out: SList[] = [];
        for (let i = 0; i + 1 < pts.length; i++) if (!samePoint(pts[i]!, pts[i + 1]!)) out.push(gLine('fp_', pts[i]!, pts[i + 1]!, style));
        return out;
      }
      default:
        return [];
    }
  }

  // ───────────── 旋轉、翻面、鏡射 ─────────────

  private transform(name: string, fn: (items: FpItem[]) => void): void {
    const items = this.selected();
    if (items.length === 0) return;
    const nodes = items.map((it) => it.node);
    this.editor.edit(name, nodes, () => fn(items));
    this.env.changed('doc');
  }

  rotate(ccw: boolean): void {
    this.transform('rotate', (items) => rotateItems(items, ccw ? this.env.rotateStep() : -this.env.rotateStep(), selectionPivot(items, this.env.grid())));
  }

  flip(): void {
    this.transform('flip', (items) => flipItems(items, flipPivot(items)));
  }

  mirror(axis: MirrorAxis): void {
    this.transform('mirror', (items) => mirrorItems(items, axis, mirrorPivot(items, this.env.grid())));
  }

  // ───────────── 刪除、複製、貼上 ─────────────

  deleteSelection(): void {
    const items = this.selected().filter((it) => it.kind !== 'field');
    if (items.length === 0) return;
    this.editor.remove(items.map((it) => it.node), this.env.doc().root, 'delete');
    this.selection.clear();
    this.env.changed('doc');
    this.env.changed('selection');
  }

  private copies(): SList[] {
    return this.selected().filter((it) => COPYABLE.has(it.node.head)).map((it) => it.node);
  }

  /** 複製選取的物件（寫入內部剪貼簿與系統剪貼簿）。 */
  async copy(): Promise<boolean> {
    const nodes = this.copies();
    if (nodes.length === 0) return false;
    const root = new SList([sym('kicad_mod_clip'), ...nodes.map((n) => n.clone())]);
    this.clip = serialize(root);
    void writeClipboardText(this.clip);
    this.env.status(`已複製 ${nodes.length} 個物件`);
    return true;
  }

  async cut(): Promise<void> {
    if (await this.copy()) this.deleteSelection();
  }

  /** 把剪貼簿的物件放進文件，跟著游標走，按一下放下。 */
  async paste(): Promise<void> {
    const text = this.clip ?? (await readClipboardText());
    if (!text) return this.env.status('剪貼簿沒有可貼上的物件');
    let nodes: SList[];
    try {
      const root = parse(text);
      if (root.head !== 'kicad_mod_clip') return this.env.status('剪貼簿的內容不是封裝物件');
      nodes = root.lists().filter((n) => COPYABLE.has(n.head));
    } catch {
      return this.env.status('剪貼簿的內容無法解析');
    }
    this.placeNew(nodes);
  }

  /** Ctrl+D：複製選取的物件並跟著游標走。 */
  duplicate(incrementPads = false): void {
    const nodes = this.copies().map((n) => n.clone());
    if (nodes.length === 0) return;
    if (incrementPads) for (const n of nodes) if (n.head === 'pad') incrementPadNumber(n);
    this.placeNew(nodes);
  }

  private placeNew(nodes: SList[]): void {
    if (nodes.length === 0) return;
    for (const n of nodes) renewUuids(n);
    this.editor.history.begin('paste');
    for (const n of nodes) this.editor.addTop(n, ORDER, TAIL);
    this.setSelection(nodes);
    const items = this.items().filter((it) => nodes.includes(it.node));
    const ref = selectionPivot(items, this.env.grid());
    // 貼上的物件以參考點對齊游標；按一下放下後與插入合併為同一步復原
    this.mode = { k: 'move', ref, from: this.snap(ref), nodes, saved: nodes.map(snapshot), delta: { x: 0, y: 0 }, place: true };
    this.updateMove();
    this.env.changed('doc');
  }

  // ───────────── 復原、重做 ─────────────

  undo(): void {
    if (this.mode.k === 'move') return this.cancel();
    if (this.editor.undo()) this.afterHistory();
  }

  redo(): void {
    if (this.editor.redo()) this.afterHistory();
  }

  private afterHistory(): void {
    const alive = new Set(this.items().map((it) => it.node));
    for (const n of [...this.selection]) if (!alive.has(n)) this.selection.delete(n);
    this.env.changed('doc');
    this.env.changed('selection');
  }

  /** 選取範圍的外框（世界座標），Properties 與疊圖用。 */
  selectionBox(): { minX: number; minY: number; maxX: number; maxY: number } | null {
    const items = this.selected();
    if (items.length === 0) return null;
    let b = itemBBox(items[0]!);
    for (const it of items.slice(1)) {
      const c = itemBBox(it);
      b = { minX: Math.min(b.minX, c.minX), minY: Math.min(b.minY, c.minY), maxX: Math.max(b.maxX, c.maxX), maxY: Math.max(b.maxY, c.maxY) };
    }
    return b;
  }
}

function renewUuids(n: SList): void {
  const stack: SList[] = [n];
  while (stack.length > 0) {
    const l = stack.pop()!;
    if (l.compactXY) continue;
    const u = l.child('uuid');
    if (u) u.items[1] = newUuid();
    for (const c of l.lists()) if (c.head !== 'effects' && c.head !== 'stroke') stack.push(c);
  }
}

/** 焊盤編號的數字尾巴加一（`Ctrl+Shift+D`）；沒有數字尾巴的不動。 */
function incrementPadNumber(n: SList): void {
  const t = n.argText(0) ?? '';
  const m = /^(.*?)(\d+)$/.exec(t);
  if (m) n.items[1] = `${m[1]}${Number(m[2]) + 1}`;
}
