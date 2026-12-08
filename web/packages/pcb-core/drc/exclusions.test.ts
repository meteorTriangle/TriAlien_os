// DRC 排除清單（15-F2b）：鍵的寫法與 KiCad 10.0.8 存出的相同（rec-pcb16 exsave 的 microwave），讀的時候整串比對。
import { describe, expect, it } from 'vitest';
import { NULL_UUID, applyExclusions, exclusionKey, exclusionMatches, exclusionsJson, readExclusions, withExclusion } from './exclusions';
import type { DrcViolation } from './types';

const v = (type: string, x: number, y: number, ...uuids: string[]): DrcViolation => ({
  type,
  severity: 'error',
  description: type,
  items: uuids.map((uuid) => ({ uuid, description: '', pos: { x, y } })),
  marker: { x, y },
  excluded: false,
});

describe('DRC exclusions', () => {
  const short = v('shorting_items', 338.44738, 144.16786, '21a60117-b803-4e2f-aae3-2473138e7cfb', '9ec8632a-f24d-49db-8acf-2013c220b809');
  const clr = v('clearance', 67.4497, 144.78, '08e6510a-33ef-469c-adba-fa75fa9ef694', '21a60117-b803-4e2f-aae3-2473138e7cfb');

  it('writes the key like KiCad (type|x nm|y nm|uuid|uuid)', () => {
    expect(exclusionKey(short)).toBe('shorting_items|338447380|144167860|21a60117-b803-4e2f-aae3-2473138e7cfb|9ec8632a-f24d-49db-8acf-2013c220b809');
    expect(exclusionKey(v('via_dangling', 130.959409, 65.559501, '438e11bc-6c89-48ba-9c13-e6b8852c4413'))).toBe(`via_dangling|130959409|65559501|438e11bc-6c89-48ba-9c13-e6b8852c4413|${NULL_UUID}`);
  });

  it('keeps the list sorted by key and the comment in the second column (KiCad 存出的順序)', () => {
    let list = withExclusion([], short, true, 'reviewed ok');
    list = withExclusion(list, clr, true);
    expect(exclusionsJson(list)).toEqual([
      ['clearance|67449700|144780000|08e6510a-33ef-469c-adba-fa75fa9ef694|21a60117-b803-4e2f-aae3-2473138e7cfb', ''],
      ['shorting_items|338447380|144167860|21a60117-b803-4e2f-aae3-2473138e7cfb|9ec8632a-f24d-49db-8acf-2013c220b809', 'reviewed ok'],
    ]);
    expect(exclusionsJson(withExclusion(list, short, false))).toHaveLength(1);
    // 重新排除換註解：不重複
    expect(exclusionsJson(withExclusion(list, short, true, 'again')).filter((e) => e[1] === 'again')).toHaveLength(1);
  });

  it('matches only the exact key (KiCad: 1 nm off or swapped uuids are not excluded)', () => {
    const proj = { board: { design_settings: { drc_exclusions: [[exclusionKey(clr), 'c']] } } };
    const [e] = readExclusions(proj);
    expect(e!.comment).toBe('c');
    expect(exclusionMatches(e!, clr)).toBe(true);
    expect(exclusionMatches(e!, { ...clr, marker: { x: 67.449701, y: 144.78 } })).toBe(false);
    expect(exclusionMatches(e!, { ...clr, items: [...clr.items].reverse() })).toBe(false);
  });

  it('falls back to the same type and items when KiCad placed the marker elsewhere, and keeps its key', () => {
    const kicadKey = 'clearance|67400000|144700000|21a60117-b803-4e2f-aae3-2473138e7cfb|08e6510a-33ef-469c-adba-fa75fa9ef694';
    const list = readExclusions({ board: { design_settings: { drc_exclusions: [[kicadKey, 'k'], [exclusionKey(short), '']] } } });
    const far = v('clearance', 10, 10, '08e6510a-33ef-469c-adba-fa75fa9ef694', '21a60117-b803-4e2f-aae3-2473138e7cfb');
    const a = { ...clr, items: [...clr.items], marker: { ...clr.marker } };
    const s = { ...short, marker: { ...short.marker } };
    const other = v('silk_overlap', 67.4, 144.7, '08e6510a-33ef-469c-adba-fa75fa9ef694', '21a60117-b803-4e2f-aae3-2473138e7cfb');
    applyExclusions(list, [far, s, a, other]);
    // 整串相同的先配；剩下的配同類型同物件、標記最近的那筆
    expect(s.excluded).toBe(true);
    expect(s.excludedBy).toBeUndefined();
    expect([a.excluded, far.excluded, other.excluded]).toEqual([true, false, false]);
    expect(a.comment).toBe('k');
    expect(a.excludedBy).toBe(kicadKey);
    // 改註解、取消排除都用檔案裡的鍵
    expect(exclusionsJson(withExclusion(list, a, true, 'new')).find((e) => e[1] === 'new')![0]).toBe(kicadKey);
    expect(exclusionsJson(withExclusion(list, a, false))).toEqual([[exclusionKey(short), '']]);
  });
});
