// KiCad 10.0.8 存檔順序（15-C，D15-5）：KiCad 存出的板打亂物件順序後，用 sortForSave 必須排回原檔；
// 讀檔整理（normalizeLoaded）＋排序後，KiCad 存的板一字不差（KiCad 讀進來再存也不變）。
// 板子：fixtures 的 sortlab（`scripts/kicad-oracle/sortlab.py` 的亂數板，刻意讓前幾個比較條件相同）、editlab、padlab、
// closeup，以及 KiCad 範例板（`KICAD_CORPUS`，沒有就跳過）。
import { describe, expect, it } from 'vitest';
import { parse, serialize, SList } from '@webos/eda-core';
import { corpusRoot, env, fs, path, walk } from '@webos/eda-core/testing/env';
import { editCtx, normalizeLoaded } from './board-edit';
import { KICAD10_BOARD_VERSION, naturalCompare, netCodes, sortForSave } from './save-order';

const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures');
const read = (f: string): string => fs.readFileSync(f, 'utf8');

/** 固定種子的亂數（mulberry32）。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 把符合 `is` 的子節點在它們佔的位置之間打亂。 */
function shuffleSlots(n: SList, is: (c: SList) => boolean, r: () => number): void {
  const idx: number[] = [];
  n.items.forEach((c, i) => {
    if (c instanceof SList && is(c)) idx.push(i);
  });
  const xs = idx.map((i) => n.items[i]!);
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
  idx.forEach((i, k) => (n.items[i] = xs[k]!));
}

const TOP = new Set(['footprint', 'gr_line', 'gr_rect', 'gr_circle', 'gr_arc', 'gr_poly', 'gr_curve', 'gr_text', 'gr_text_box', 'dimension', 'target', 'segment', 'arc', 'via', 'zone']);
/** 封裝內各自排序的幾群（KiCad 的檔案裡同一群連在一起）。 */
const FP_GROUPS = [new Set(['fp_line', 'fp_rect', 'fp_circle', 'fp_arc', 'fp_poly', 'fp_curve']), new Set(['fp_text']), new Set(['pad'])];

describe('naturalCompare', () => {
  it('orders pad numbers like KiCad', () => {
    const xs = ['10', '2', '', 'A1', 'a1', '1', 'B2', 'A10', 'A2', '01'];
    expect([...xs].sort(naturalCompare)).toEqual(['', '1', '01', '2', '10', 'A1', 'A2', 'A10', 'B2', 'a1']);
  });
});

const boards = [
  ...['s1', 's2', 's3'].map((s) => path.join(FIX, 'sortlab', `${s}.kicad_pcb`)),
  ...['editlab', 'padlab', 'closeup'].map((b) => path.join(FIX, `${b}.kicad_pcb`)),
];

describe('sortForSave restores KiCad 10 order', () => {
  for (const f of boards) {
    it(path.basename(f), () => {
      const text = read(f);
      for (let seed = 1; seed <= 5; seed++) {
        const root = parse(text);
        const nets = netCodes(root);
        const r = rng(seed);
        shuffleSlots(root, (c) => TOP.has(c.head), r);
        for (const fp of root.children('footprint')) for (const g of FP_GROUPS) shuffleSlots(fp, (c) => g.has(c.head), r);
        sortForSave(root, nets);
        const out = serialize(root);
        const dump = env('PCB_EDIT_DUMP');
        if (dump && out !== text) fs.writeFileSync(path.join(dump, `${path.basename(f)}.${seed}.ours`), out);
        if (out !== text) expect.fail(`${path.basename(f)} seed ${seed}: order differs from KiCad`);
      }
    });
  }
});

/** 讀檔整理＋排序後序列化（編輯器存檔時做的事）。 */
function resave(text: string): string {
  const root = parse(text);
  const nets = netCodes(root);
  normalizeLoaded(root, editCtx(root));
  sortForSave(root, nets);
  return serialize(root);
}

describe('load and save keeps KiCad-saved boards byte for byte', () => {
  // editlab 的 fp_curve 在 30° 封裝裡每存一次就漂移 1 nm（KiCad 自己也是），所以比對 KiCad 再存一次的檔
  const kicadResave = (f: string): string => {
    const again = path.join(FIX, 'edit', path.basename(f, '.kicad_pcb'), 'save.kicad_pcb');
    return fs.existsSync(again) ? read(again) : read(f);
  };
  for (const f of boards) it(path.basename(f), () => expect(resave(read(f)) === kicadResave(f)).toBe(true));

  const root = corpusRoot();
  // KiCad 自己也會改的：video 的標註文字小數點（地區設定），complex_hierarchy 沒有 uuid 的覆銅區（KiCad 給亂數 uuid 再排序）
  const KNOWN = new Set(['video.kicad_pcb', 'complex_hierarchy.kicad_pcb']);
  const corpus = root ? walk(path.join(root, 'demos'), (n) => n.endsWith('.kicad_pcb')) : [];
  // 舊格式（KiCad 存檔時會整個升級，我們不模擬）：整理＋排序後要等於單純讀進來再寫出（順序與內容都不動；
  // 有幾塊範例板不是 KiCad 的排版，單純讀寫本來就會變）
  it.skipIf(!root)('KiCad demo boards (KiCad 10 format: identical; older: unchanged)', () => {
    const bad: string[] = [];
    let k10 = 0;
    for (const f of corpus) {
      const text = read(f);
      const v = parse(text).num('version', 0);
      if (v >= KICAD10_BOARD_VERSION) k10++;
      if (KNOWN.has(path.basename(f))) continue;
      const want = v >= KICAD10_BOARD_VERSION ? text : serialize(parse(text));
      if (resave(text) !== want) bad.push(`${f.slice(root!.length + 1)} (${v})`);
    }
    expect(k10).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  }, 600_000);
});
