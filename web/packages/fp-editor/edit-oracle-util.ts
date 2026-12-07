// 編輯運算的對照測試用工具（D14-3）：把 KiCad 10.0.8 存下來的封裝與本地編輯結果整理成「可比對的物件清單」。
// 比較的是位置與幾何（座標、角度、層、線寬、文字、justify），不看 uuid、屬性順序與 KiCad 另外補的欄位
// （例如通孔焊盤的 `remove_unused_layers`），也不看物件順序（KiCad 存檔時圖形依層排序）。
import { SList, type Node } from '@webos/eda-core';

export interface Canon {
  /** 不含數字的鍵：種類、層、文字、justify…；兩邊同一個鍵的物件要一一對應。 */
  key: string;
  /** 依序的數字（座標、角度、尺寸…）。 */
  nums: number[];
}

const nums = (n: SList | undefined, count: number): number[] => Array.from({ length: count }, (_, i) => n?.argNum(i) ?? 0);

function ptsOf(n: SList): number[] {
  const pts = n.child('pts');
  if (!pts) return [];
  return pts.lists().flatMap((p) => [p.argNum(0), p.argNum(1)]);
}

function justifyOf(n: SList): string {
  const j = n.child('effects')?.child('justify');
  return j ? j.atoms().map(String).sort().join(',') : '';
}

/** 物件的角度（`at` 的第三個數字；沒有就是 0）。 */
const angleOf = (n: SList): number => {
  const a = n.child('at');
  return a && a.length >= 4 ? a.argNum(2) : 0;
};

/** 把角度折到 [0, 360)，並把 -0 當 0。 */
export const normAngle = (a: number): number => (((a % 360) + 360) % 360) + 0;

/** 一個封裝的可比對清單（焊盤、圖形、文字、可見欄位）。 */
export function canonical(root: SList): Canon[] {
  const out: Canon[] = [];
  for (const c of root.lists()) {
    const layer = c.text('layer') ?? '';
    switch (c.head) {
      case 'pad': {
        const at = c.child('at');
        const layers = (c.child('layers')?.atoms() ?? []).map(String).sort().join(',');
        const drill = c.child('drill');
        const oval = drill?.argText(0) === 'oval';
        out.push({
          key: `pad|${c.argText(0)}|${c.argText(1)}|${c.argText(2)}|${layers}|${oval ? 'oval' : ''}`,
          nums: [...nums(at, 2), normAngle(angleOf(c)), ...nums(c.child('size'), 2), ...(drill ? (oval ? [drill.argNum(1), drill.argNum(2)] : [drill.argNum(0)]) : []), c.num('roundrect_rratio', 0)],
        });
        break;
      }
      case 'fp_line':
        out.push({ key: `line|${layer}`, nums: [...nums(c.child('start'), 2), ...nums(c.child('end'), 2), c.child('stroke')?.num('width', 0) ?? 0] });
        break;
      case 'fp_rect':
        out.push({ key: `rect|${layer}|${c.text('fill') ?? ''}`, nums: [...nums(c.child('start'), 2), ...nums(c.child('end'), 2), c.child('stroke')?.num('width', 0) ?? 0] });
        break;
      case 'fp_circle':
        out.push({ key: `circle|${layer}|${c.text('fill') ?? ''}`, nums: [...nums(c.child('center'), 2), ...nums(c.child('end'), 2), c.child('stroke')?.num('width', 0) ?? 0] });
        break;
      case 'fp_arc':
        out.push({ key: `arc|${layer}`, nums: [...nums(c.child('start'), 2), ...nums(c.child('mid'), 2), ...nums(c.child('end'), 2), c.child('stroke')?.num('width', 0) ?? 0] });
        break;
      case 'fp_poly':
        out.push({ key: `poly|${layer}|${c.text('fill') ?? ''}`, nums: [...ptsOf(c), c.child('stroke')?.num('width', 0) ?? 0] });
        break;
      case 'fp_curve':
        out.push({ key: `curve|${layer}`, nums: [...ptsOf(c), c.child('stroke')?.num('width', 0) ?? 0] });
        break;
      case 'fp_text':
        out.push({ key: `text|${c.argText(0)}|${c.argText(1)}|${layer}|${justifyOf(c)}`, nums: [...nums(c.child('at'), 2), normAngle(angleOf(c))] });
        break;
      case 'property': {
        if (c.flag('hide') || c.child('effects')?.flag('hide')) break;
        out.push({ key: `field|${c.argText(0)}|${layer}|${justifyOf(c)}`, nums: [...nums(c.child('at'), 2), normAngle(angleOf(c))] });
        break;
      }
      default:
    }
  }
  return out;
}

/** 兩份清單是否對應（同一個鍵的物件，數字逐一在 `tol` 內）；回傳差異說明，相同回傳 null。 */
export function diffCanonical(got: Canon[], want: Canon[], tol = 2e-6): string | null {
  const group = (l: Canon[]): Map<string, number[][]> => {
    const m = new Map<string, number[][]>();
    for (const c of l) m.set(c.key, [...(m.get(c.key) ?? []), c.nums]);
    return m;
  };
  const g = group(got);
  const w = group(want);
  const problems: string[] = [];
  const keys = new Set([...g.keys(), ...w.keys()]);
  for (const k of keys) {
    const a = g.get(k) ?? [];
    const b = [...(w.get(k) ?? [])];
    if (a.length !== b.length) {
      problems.push(`${k}: got ${a.length}, want ${b.length}`);
      continue;
    }
    for (const x of a) {
      const i = b.findIndex((y) => y.length === x.length && y.every((v, j) => Math.abs(v - x[j]!) <= tol));
      if (i < 0) problems.push(`${k}: got [${x.join(', ')}] — want one of ${b.map((y) => `[${y.join(', ')}]`).join(' ')}`);
      else b.splice(i, 1);
    }
  }
  return problems.length ? problems.join('\n') : null;
}

export type { Node };
