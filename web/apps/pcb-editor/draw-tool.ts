// PCB 編輯器的繪圖工具（15-D）：線、弧、矩形、圓、多邊形、貝茲曲線。點擊流程與封裝編輯器相同（D14-3，同一套 KiCad 工具），
// 板上的差異由 `rec-pcb9.sh` 實測：節點是 `gr_*`、層是作用層、線寬取 Board Setup › Text & Graphics 的預設；
// 線段角度看左側工具列的 Line modes（預設 Free：ln-dwgs 的 (91,91)→(96,93) 沒有被鎖成 45°）。
// 工具列按鈕啟動時第一次點擊才是起點；熱鍵啟動時從游標目前的位置立刻開始（與封裝編輯器相同）。
import { gArc, gCircle, gLine, gPoly, gRect, list, newUuid, round6, sym, type SList, type Vec2 } from '@webos/eda-core';
import { arcPoints3, polyClosingBend, polyLeader, samePoint, simplifyClosed, snap45, snapSweep45, stepSweep } from '../shared/draw';

export type ShapeTool = 'line' | 'arc' | 'rect' | 'circle' | 'poly' | 'bezier';
export type LineMode = 'free' | '90' | '45';

export interface Mods {
  shift: boolean;
  ctrl: boolean;
}

export interface DrawHost {
  activeLayer(): string;
  /** 吸附格點。 */
  snap(p: Vec2): Vec2;
  /** 這一層的預設線寬（mm）。 */
  lineWidth(layer: string): number;
  lineMode(): LineMode;
  /** 加入新物件（一步復原）。 */
  add(nodes: SList[], label: string): void;
  /** 預覽改變，要重畫。 */
  changed(): void;
  /** 多邊形封閉時改成別的物件（覆銅區、規則區域的外框）；回傳 null 照常畫成 gr_poly。 */
  closePoly?(pts: Vec2[]): { nodes: SList[]; label: string } | null;
}

interface State {
  tool: ShapeTool;
  pts: Vec2[];
  /** 多邊形每次點擊加入幾個點（含折點），BackSpace 用。 */
  counts: number[];
  sweep: number;
  lastAngle: number;
  armed?: boolean;
}

/** 90° 模式：只取水平或垂直（較長的那一軸）。 */
function snap90(from: Vec2, to: Vec2): Vec2 {
  return Math.abs(to.x - from.x) >= Math.abs(to.y - from.y) ? { x: to.x, y: from.y } : { x: from.x, y: to.y };
}

export class ShapeDrawTool {
  private st: State | null = null;
  private cursor: Vec2 = { x: 0, y: 0 };
  private mods: Mods = { shift: false, ctrl: false };

  constructor(private host: DrawHost) {}

  get active(): ShapeTool | null {
    return this.st?.tool ?? null;
  }

  /** 正在畫（已經有點）：Esc 先取消這一筆，而不是結束工具。 */
  get drawing(): boolean {
    return (this.st?.pts.length ?? 0) > 0;
  }

  start(tool: ShapeTool, at?: Vec2): void {
    this.st = { tool, pts: [], counts: [], sweep: 0, lastAngle: 0 };
    if (at) {
      this.cursor = at;
      this.st.pts = [this.host.snap(at)];
      this.st.counts = [1];
    }
    this.host.changed();
  }

  /** Esc：畫到一半時取消這一筆（回傳 true），否則結束工具（回傳 false，呼叫端換回選取工具）。 */
  cancel(): boolean {
    const t = this.st;
    if (t && t.pts.length > 0) {
      t.pts = [];
      t.counts = [];
      t.sweep = 0;
      this.host.changed();
      return true;
    }
    this.st = null;
    this.host.changed();
    return false;
  }

  stop(): void {
    this.st = null;
    this.host.changed();
  }

  move(raw: Vec2, mods: Mods): void {
    this.cursor = raw;
    this.mods = mods;
    this.trackSweep();
    if (this.drawing) this.host.changed();
  }

  private constrained(from: Vec2): Vec2 {
    if (this.mods.ctrl) return this.cursor;
    const c = this.host.snap(this.cursor);
    const m = this.host.lineMode();
    return m === '45' ? snap45(from, c) : m === '90' ? snap90(from, c) : c;
  }

  private rectEnd(a: Vec2): Vec2 {
    if (!this.mods.ctrl) return this.host.snap(this.cursor);
    const c = this.cursor;
    const side = Math.max(Math.abs(c.x - a.x), Math.abs(c.y - a.y));
    return { x: a.x + (c.x < a.x ? -side : side), y: a.y + (c.y < a.y ? -side : side) };
  }

  private arcSweep(): number {
    const t = this.st!;
    return this.host.lineMode() !== 'free' && !this.mods.ctrl ? snapSweep45(t.sweep) : t.sweep;
  }

  private trackSweep(): void {
    const t = this.st;
    if (t?.tool !== 'arc' || t.pts.length < 2) return;
    const r = stepSweep(t.pts[0]!, this.host.snap(this.cursor), t.lastAngle, t.sweep);
    t.lastAngle = r.angle;
    t.sweep = r.sweep;
    if (t.armed && Math.abs(t.sweep) > 1e-9) {
      t.armed = false;
      const first = this.host.lineMode() !== 'free' && !this.mods.ctrl ? snapSweep45(t.sweep) : t.sweep;
      if (t.sweep > 0 && first >= Math.PI / 2 - 1e-9) t.sweep -= 2 * Math.PI;
    }
  }

  private style(layer: string): { layer: string; width: number; lineType: string } {
    return { layer, width: this.host.lineWidth(layer), lineType: 'default' };
  }

  click(raw: Vec2, mods: Mods): void {
    const t = this.st;
    if (!t) return;
    this.cursor = raw;
    this.mods = mods;
    const layer = this.host.activeLayer();
    const s = this.style(layer);
    const p = this.host.snap(raw);
    switch (t.tool) {
      case 'line': {
        if (t.pts.length === 0) {
          t.pts = [p];
          break;
        }
        const start = t.pts[0]!;
        const end = this.constrained(start);
        if (samePoint(start, end)) {
          t.pts = [];
          break;
        }
        this.host.add([gLine('gr_', start, end, s)], 'Draw Line');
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
        this.host.add([t.tool === 'rect' ? gRect('gr_', a, q, s) : gCircle('gr_', a, q, s)], t.tool === 'rect' ? 'Draw Rectangle' : 'Draw Circle');
        t.pts = [];
        break;
      }
      case 'arc': {
        if (t.pts.length === 0) t.pts = [p];
        else if (t.pts.length === 1) {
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
          this.host.add([gArc('gr_', a.start, a.mid, a.end, s)], 'Draw Arc');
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
        // 點回最後一點或第一點都封閉（rec-pcb10 poly-first；雙擊、End 也是，Return 不是：poly-ret 什麼都沒存）
        if (samePoint(t.pts[t.pts.length - 1]!, p) || (t.pts.length >= 3 && samePoint(t.pts[0]!, p))) {
          this.finishPoly();
          break;
        }
        const add = this.polyAdd(p);
        t.pts.push(...add);
        t.counts.push(add.length);
        break;
      }
      case 'bezier': {
        // rec-pcb9 bezier：點 1 起點、點 2 第一個控制點、點 3 終點、點 4 是終點的「把手」，
        // 第二個控制點是把手對終點的鏡射（(91,93)(96,93)(92,91)(95,91) 存成 (91,93)(96,93)(89,91)(92,91)）
        if (t.pts.length > 0 && samePoint(t.pts[t.pts.length - 1]!, p)) break;
        t.pts.push(p);
        if (t.pts.length === 4) {
          const [a, c1, b, h] = t.pts as [Vec2, Vec2, Vec2, Vec2];
          this.host.add([bezierNode(a, c1, mirror(h, b), b, s)], 'Draw Bezier Curve');
          t.pts = [];
        }
        break;
      }
    }
    this.host.changed();
  }

  /** 雙擊：線結束這一串、多邊形封閉。 */
  dblclick(raw: Vec2, mods: Mods): void {
    const t = this.st;
    if (!t) return;
    if (t.tool === 'poly' && t.pts.length > 0) {
      this.click(raw, mods);
      if (this.st?.pts.length) this.finishPoly();
    } else if (t.tool === 'line' && t.pts.length > 0) {
      t.pts = [];
      this.host.changed();
    }
  }

  /** Enter／End：多邊形封閉。 */
  finish(): void {
    if (this.st?.tool === 'poly' && this.st.pts.length > 0) this.finishPoly();
  }

  /** BackSpace：多邊形刪掉最近一次點擊加入的頂點。 */
  backspace(): void {
    const t = this.st;
    if (t?.tool !== 'poly' || t.counts.length === 0) return;
    const n = t.counts.pop()!;
    t.pts.splice(t.pts.length - n, n);
    this.host.changed();
  }

  private polyAdd(p: Vec2): Vec2[] {
    const t = this.st!;
    const last = t.pts[t.pts.length - 1]!;
    const prev = t.pts.length > 1 ? t.pts[t.pts.length - 2] : undefined;
    const m = this.host.lineMode();
    if (this.mods.ctrl || m === 'free') return [p];
    if (m === '90') {
      const q = snap90(last, p);
      return samePoint(q, p) ? [p] : [q, p];
    }
    return polyLeader(prev, last, p);
  }

  private finishPoly(): void {
    const t = this.st;
    if (!t || t.pts.length === 0) return;
    const layer = this.host.activeLayer();
    const pts = [...t.pts];
    if (this.host.lineMode() === '45') pts.push(...polyClosingBend(pts[pts.length - 2], pts[pts.length - 1]!, pts[0]!));
    const clean = simplifyClosed(pts);
    t.pts = [];
    t.counts = [];
    if (clean.length >= 3) {
      const other = this.host.closePoly?.(clean);
      if (other) this.host.add(other.nodes, other.label);
      else this.host.add([gPoly('gr_', clean, { ...this.style(layer), lineType: 'solid', filled: true })], 'Draw Polygon');
    }
    this.host.changed();
  }

  /** 進行中的預覽（不在文件裡的臨時節點）。 */
  preview(): SList[] {
    const t = this.st;
    if (!t || t.pts.length === 0) return [];
    const layer = this.host.activeLayer();
    const s = { ...this.style(layer), uuid: false as const };
    const cur = this.host.snap(this.cursor);
    switch (t.tool) {
      case 'line':
        return [gLine('gr_', t.pts[0]!, this.constrained(t.pts[0]!), s)];
      case 'rect':
        return [gRect('gr_', t.pts[0]!, this.rectEnd(t.pts[0]!), s)];
      case 'circle':
        return [gCircle('gr_', t.pts[0]!, cur, s)];
      case 'arc': {
        if (t.pts.length < 2) return [gLine('gr_', t.pts[0]!, cur, { ...s, width: 0.05 })];
        const a = arcPoints3(t.pts[0]!, t.pts[1]!, this.arcSweep());
        return [gArc('gr_', a.start, a.mid, a.end, s), gLine('gr_', t.pts[0]!, t.pts[1]!, { ...s, width: 0.05 })];
      }
      case 'poly': {
        const pts = [...t.pts, ...this.polyAdd(cur)];
        const out: SList[] = [];
        for (let i = 0; i + 1 < pts.length; i++) if (!samePoint(pts[i]!, pts[i + 1]!)) out.push(gLine('gr_', pts[i]!, pts[i + 1]!, s));
        return out;
      }
      case 'bezier': {
        const [a, c1, b] = t.pts;
        if (!c1) return [gLine('gr_', a!, cur, s)];
        if (!b) return [bezierNode(a!, c1, cur, cur, s)];
        return [bezierNode(a!, c1, mirror(cur, b), b, s)];
      }
    }
  }
}

const mirror = (p: Vec2, about: Vec2): Vec2 => ({ x: 2 * about.x - p.x, y: 2 * about.y - p.y });

/** `(gr_curve (pts 起點 控制點1 控制點2 終點) (stroke) (layer))`。 */
export function bezierNode(a: Vec2, c1: Vec2, c2: Vec2, b: Vec2, s: { layer: string; width: number; lineType: string; uuid?: false }): SList {
  const xy = (p: Vec2): SList => list('xy', round6(p.x), round6(p.y));
  const n = list('gr_curve', list('pts', xy(a), xy(c1), xy(c2), xy(b)), list('stroke', list('width', round6(s.width)), list('type', sym(s.lineType))), list('layer', s.layer));
  if (s.uuid !== false) n.push(list('uuid', newUuid()));
  return n;
}

