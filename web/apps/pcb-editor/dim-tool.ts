// 標註工具（15-D）：Place › Draw Dimensions 的對齊、正交、中心、半徑標註與引線。點擊流程與新節點的格式照 rec-pcb9：
// - 對齊：起點、終點，第三下決定橫桿的距離（height = 游標在法線方向的投影）。
// - 正交：起點、終點，第三下決定方向與距離：游標離兩點外框中心的水平距離較大時量垂直距離（orientation 1，
//   橫桿在 x = 游標 x；dim-orth 的 (91,93)(96,92) 游標 (96,91) 存成 orientation 1、height 5），否則量水平距離。
// - 中心：中心、臂端兩下。半徑：中心、圓上一點兩下（prefix "R "、leader_length 3.81）。引線：箭頭尖端、折點兩下，
//   之後開 Dimension Properties（文字預設 "Leader"）。半徑與引線的文字放在折點右邊 12.7 mm（兩個實驗都是；推定是固定值）。
// 新標註的格式取 Board Setup 的預設（units 3 automatic、units_format 0、precision 4、suppress_zeroes、arrow 1.27、
// extension_offset 0.5、extension_height = 箭頭長 × sin 27.5°，存成 0.58642）；文字大小、線寬取所在層類別的預設。
import { list, newUuid, sym, yesNo, type SList, type Vec2 } from '@webos/eda-core';
import { updateDimensionText, type DimType } from '@webos/pcb-core';
import { layerClassOf } from '../shared/draw';
import { round6 } from '../shared/kicad-props';
import type { BoardDefaults } from './board-defaults';

export interface DimHost {
  activeLayer(): string;
  snap(p: Vec2): Vec2;
  defaults(): BoardDefaults;
  add(n: SList, label: string): void;
  /** 引線畫好之後開屬性對話框（OK 才加入；回傳 false 取消）。 */
  confirmLeader?(n: SList): Promise<boolean>;
  changed(): void;
}

const LABEL: Record<DimType, string> = {
  aligned: 'Draw Aligned Dimension',
  orthogonal: 'Draw Orthogonal Dimension',
  center: 'Draw Center Dimension',
  radial: 'Draw Radial Dimension',
  leader: 'Draw Leader',
};

/** 文字放在折點右邊的距離（rec-pcb9 dim-rad 與 leader 都是 12.7 mm）。 */
const TEXT_OFFSET = 12.7;

export function newDimension(type: DimType, layer: string, d: BoardDefaults, a: Vec2, b: Vec2, cursor?: Vec2, uuid = true): SList {
  const c = d.classes[layerClassOf(layer)];
  const dm = d.dims;
  const n = list('dimension', list('type', sym(type)), list('layer', layer));
  if (uuid) n.push(list('uuid', newUuid()));
  n.push(list('pts', list('xy', round6(a.x), round6(a.y)), list('xy', round6(b.x), round6(b.y))));
  if (type === 'aligned') {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    const p = cursor ?? b;
    n.push(list('height', round6(((p.x - a.x) * -dy + (p.y - a.y) * dx) / l)));
  } else if (type === 'orthogonal') {
    const p = cursor ?? b;
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const vertical = Math.abs(p.x - cx) > Math.abs(p.y - cy);
    n.push(list('height', round6(vertical ? p.x - a.x : p.y - a.y)), list('orientation', vertical ? 1 : 0));
  } else if (type === 'radial') n.push(list('leader_length', round6(dm.arrowLength * 3)));
  const overshoot = Math.round(dm.arrowLength * Math.sin((27.5 * Math.PI) / 180) * 1e5) / 1e5;
  if (type !== 'center') {
    const f = list('format', list('prefix', type === 'radial' ? 'R ' : ''), list('suffix', ''), list('units', type === 'leader' ? 0 : dm.units), list('units_format', dm.unitsFormat), list('precision', dm.precision));
    if (type === 'leader') f.push(list('override_value', 'Leader'));
    else if (dm.suppressZeroes) f.push(list('suppress_zeroes', yesNo(true)));
    n.push(f);
  }
  const style = list('style', list('thickness', round6(c.lineWidth)), list('arrow_length', round6(dm.arrowLength)), list('text_position_mode', dm.textPosition));
  if (type === 'aligned' || type === 'orthogonal') style.push(list('arrow_direction', sym('outward')), list('extension_height', overshoot));
  if (type === 'leader') style.push(list('text_frame', 0));
  style.push(list('extension_offset', round6(dm.extensionOffset)));
  if (type !== 'leader') style.push(list('keep_text_aligned', yesNo(dm.keepTextAligned)));
  n.push(style);
  if (type !== 'center') {
    let at = { x: 0, y: 0 };
    if (type === 'leader') at = { x: b.x + TEXT_OFFSET, y: b.y };
    else if (type === 'radial') {
      const L = dm.arrowLength * 3;
      const ux = b.x - a.x;
      const uy = b.y - a.y;
      const l = Math.hypot(ux, uy) || 1;
      at = { x: b.x + (ux / l) * L + TEXT_OFFSET, y: b.y + (uy / l) * L };
    }
    const t = list('gr_text', type === 'leader' ? 'Leader' : '', list('at', round6(at.x), round6(at.y), 0), list('layer', layer));
    if (uuid) t.push(list('uuid', newUuid()));
    t.push(list('effects', list('font', list('size', round6(c.textHeight), round6(c.textWidth)), list('thickness', round6(c.textThickness)))));
    n.push(t);
    updateDimensionText(n);
  }
  return n;
}

export class DimTool {
  private type: DimType | null = null;
  private pts: Vec2[] = [];
  private cursor: Vec2 = { x: 0, y: 0 };

  constructor(private host: DimHost) {}

  get active(): DimType | null {
    return this.type;
  }

  get drawing(): boolean {
    return this.pts.length > 0;
  }

  start(type: DimType): void {
    this.type = type;
    this.pts = [];
    this.host.changed();
  }

  stop(): void {
    this.type = null;
    this.pts = [];
    this.host.changed();
  }

  /** Esc：畫到一半時取消這一筆（回傳 true）。 */
  cancel(): boolean {
    if (this.pts.length) {
      this.pts = [];
      this.host.changed();
      return true;
    }
    this.stop();
    return false;
  }

  move(raw: Vec2): void {
    this.cursor = this.host.snap(raw);
    if (this.pts.length) this.host.changed();
  }

  click(raw: Vec2): void {
    const t = this.type;
    if (!t) return;
    const p = this.host.snap(raw);
    this.cursor = p;
    const last = this.pts[this.pts.length - 1];
    if (last && last.x === p.x && last.y === p.y) return;
    this.pts.push(p);
    const need = t === 'aligned' || t === 'orthogonal' ? 3 : 2;
    if (this.pts.length < need) return void this.host.changed();
    const [a, b, c] = this.pts as [Vec2, Vec2, Vec2 | undefined];
    this.pts = [];
    const n = newDimension(t, this.host.activeLayer(), this.host.defaults(), a, b, c);
    if (t === 'leader' && this.host.confirmLeader) {
      void this.host.confirmLeader(n).then((ok) => ok && this.host.add(n, LABEL[t]));
    } else this.host.add(n, LABEL[t]);
    this.host.changed();
  }

  /** 進行中的預覽。 */
  preview(): SList[] {
    const t = this.type;
    if (!t || !this.pts.length) return [];
    const layer = this.host.activeLayer();
    const [a, b] = this.pts;
    if (!b) {
      if (this.cursor.x === a!.x && this.cursor.y === a!.y) return [];
      return [newDimension(t === 'orthogonal' ? 'aligned' : t, layer, this.host.defaults(), a!, this.cursor, this.cursor, false)];
    }
    return [newDimension(t, layer, this.host.defaults(), a!, b, this.cursor, false)];
  }
}
