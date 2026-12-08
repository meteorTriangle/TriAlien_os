// DRC 排除清單（15-F2b）：`.kicad_pro` 的 board.design_settings.drc_exclusions。
// 格式由 KiCad 10.0.8 排除後存檔的輸出得到（rec-pcb16 exsave）：每筆是 [鍵, 註解]，
// 鍵是 `類型|標記 x（nm）|標記 y（nm）|第一個物件 uuid|第二個物件 uuid`，只有一個物件時第二個是全 0 的 uuid；
// unconnected_items 在位置後面多兩欄 `|層|4|`（rec-pcb17：`unconnected_items|110000000|30000000|F.Cu|4|…|…`，4 的意義未知，
// 錄到的都是 4）；
// 沒有註解時是空字串；整份清單依鍵的字串順序排列（排除的先後不影響）。
// KiCad 讀的時候整串比對；這裡先整串比對，對不上的再用「同類型、同一組物件」配對（標記位置與 KiCad 不同的類型，
// KiCad 存的排除也認得；配上的違規記住檔案裡的鍵，取消排除或存檔時照原樣寫回，KiCad 再開仍對得上）。
import type { DrcViolation } from './types';

export const NULL_UUID = '00000000-0000-0000-0000-000000000000';

export interface DrcExclusion {
  key: string;
  type: string;
  /** 物件的 uuid（不含全 0 的）。 */
  uuids: string[];
  comment: string;
}

/** 違規的排除鍵（KiCad 的寫法）。 */
export function exclusionKey(v: DrcViolation): string {
  const ids = v.items.slice(0, 2).map((i) => i.uuid || NULL_UUID);
  while (ids.length < 2) ids.push(NULL_UUID);
  const extra = v.type === 'unconnected_items' ? [v.layer ?? 'F.Cu', 4] : [];
  return [v.type, Math.round(v.marker.x * 1e6), Math.round(v.marker.y * 1e6), ...extra, ...ids].join('|');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 讀 `.kicad_pro` 的排除清單（舊的純字串寫法當作沒有註解）。 */
export function readExclusions(project: unknown): DrcExclusion[] {
  const ex = (project as { board?: { design_settings?: { drc_exclusions?: unknown[] } } } | undefined)?.board?.design_settings?.drc_exclusions ?? [];
  const out: DrcExclusion[] = [];
  for (const e of Array.isArray(ex) ? ex : []) {
    const [key, comment] = Array.isArray(e) ? (e as [unknown, unknown]) : [e, ''];
    const f = String(key).split('|');
    if (f.length < 4) continue;
    out.push({ key: String(key), type: f[0]!, uuids: f.slice(3).filter((u) => UUID.test(u) && u !== NULL_UUID), comment: typeof comment === 'string' ? comment : '' });
  }
  return out;
}

/**
 * 排除是否對應這筆違規：整個鍵逐字相同。KiCad 也是這樣比的（kicad-cli 實驗：位置差 1 nm、兩個 uuid 對調都不算排除，
 * DECISIONS D15-21），所以標記位置要與 KiCad 相同，KiCad 存的排除才對得上。
 */
export function exclusionMatches(e: DrcExclusion, v: DrcViolation): boolean {
  return e.type === v.type && e.key === exclusionKey(v);
}

const sameItems = (e: DrcExclusion, v: DrcViolation): boolean => {
  const ids = v.items.slice(0, 2).map((i) => i.uuid).filter((u) => u && u !== NULL_UUID);
  return e.type === v.type && ids.length === e.uuids.length && ids.every((u) => e.uuids.includes(u));
};

/**
 * 把排除套到一次 DRC 的結果：先配整串相同的鍵，剩下的排除再配同類型、同一組物件（順序不拘）的違規，
 * 有好幾筆時取標記最近的。每筆排除只配一筆違規。
 */
export function applyExclusions(list: readonly DrcExclusion[], violations: DrcViolation[]): void {
  const left = new Set(list);
  const byKey = new Map(list.map((e) => [e.key, e]));
  const rest: DrcViolation[] = [];
  for (const v of violations) {
    const e = byKey.get(exclusionKey(v));
    if (e && left.has(e)) {
      left.delete(e);
      mark(v, e);
    } else rest.push(v);
  }
  for (const e of left) {
    const f = e.key.split('|');
    const at = { x: Number(f[1]) / 1e6, y: Number(f[2]) / 1e6 };
    let best: DrcViolation | null = null;
    let bd = Infinity;
    for (const v of rest) {
      if (v.excluded || !sameItems(e, v)) continue;
      const d = Math.hypot(v.marker.x - at.x, v.marker.y - at.y);
      if (d < bd) (bd = d), (best = v);
    }
    if (best) mark(best, e);
  }
}

function mark(v: DrcViolation, e: DrcExclusion): void {
  v.excluded = true;
  v.comment = e.comment;
  if (e.key !== exclusionKey(v)) v.excludedBy = e.key;
}

/** 新的排除清單：先去掉對應這筆違規的舊項目，排除時再加上它（依鍵排序，同 KiCad）。 */
export function withExclusion(list: readonly DrcExclusion[], v: DrcViolation, exclude: boolean, comment = ''): DrcExclusion[] {
  const out = list.filter((e) => e.key !== v.excludedBy && !exclusionMatches(e, v));
  if (exclude) {
    const key = v.excludedBy ?? exclusionKey(v);
    const f = key.split('|');
    out.push({ key, type: v.type, uuids: f.slice(3).filter((u) => UUID.test(u) && u !== NULL_UUID), comment });
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** 寫回 `.kicad_pro` 的 JSON 形式。 */
export const exclusionsJson = (list: readonly DrcExclusion[]): [string, string][] => list.map((e) => [e.key, e.comment]);
