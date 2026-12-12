// DRC 對 KiCad 10.0.8 `kicad-cli pcb drc --severity-all` 的逐筆比對（PLAN 15-F 驗收）。答案在
// fixtures/drc/kicad-drc.json.gz（scripts/kicad-oracle/drcoracle.cjs 打包）：
// · lab/*：fixtures/drc 的實驗板（zonelab.cjs 由 <名稱>.spec.json 產生，每格一個情境，見 DECISIONS D15-16～18）；
// · demos/*：KiCad 範例專案（KICAD_CORPUS/demos，有語料才跑；jetson、vme-wren 這種大板要 KICAD_CORPUS_FULL=1）。
// 只比 DRC_IMPLEMENTED 的類型：每種類型的筆數、配對（類型＋項目 uuid）、描述、項目描述與位置都要一致，
// 不一致的寫在 KNOWN（每一條都有原因；修好了就從表裡拿掉，測試會提醒）。
import { describe, expect, it } from 'vitest';
import { parse } from '@webos/eda-core';
import { CORPUS_FULL, corpusRoot, fs, path } from '@webos/eda-core/testing/env';
import { compareDrc, drcRuleLine, drcToKicadJson, DRC_IMPLEMENTED, runDrc, type KicadDrcJson, type KicadDrcViolation } from './index';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const FIX = path.join(HERE, '../fixtures/drc');
const zlib = (globalThis as unknown as { process: { getBuiltinModule(n: string): unknown } }).process.getBuiltinModule('node:zlib') as {
  gunzipSync(b: Uint8Array): { toString(enc: 'utf8'): string };
};
// [類型, 嚴重度, 描述, 項目, 是否排除（1／0）, .rpt 的規則行]
type Packed = [string, string, string, [string, number, number, string][], (0 | 1)?, string?];
interface Answer {
  ignored: string[];
  violations: Packed[];
  unconnected: Packed[];
}
const answers = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(FIX, 'kicad-drc.json.gz'))).toString('utf8')) as Record<string, Answer>;

const unpack = (v: Packed): KicadDrcViolation => ({
  type: v[0],
  severity: v[1] as KicadDrcViolation['severity'],
  description: v[2],
  items: v[3].map(([uuid, x, y, description]) => ({ uuid, pos: { x, y }, description })),
  ...(v[4] ? { excluded: true } : {}),
  ...(v[5] !== undefined ? { rule: v[5] } : {}),
});

// 已知差異（DECISIONS D15-18）。字串格式：`類型 KiCad/我們/配對` 是筆數不同；`類型: N× 種類` 是配對成功但欄位不同。
const KNOWN: Record<string, string[]> = {
  // 載入時的網路傳播：KiCad 讀檔時讓沒接焊盤的走線／過孔沿用相連物件的網路（交叉的浮動走線併成先出現的網路、
  // 覆銅裡的孤立過孔改成覆銅的網路），我們照檔案裡的網路檢查，所以多報 shorting／clearance，unconnected 也跟著不同。
  // 項目描述裡的網路名稱也是傳播後的（track_dangling、via_dangling 的 item 不同）。
  'lab/short': ['shorting_items 6/8/6', 'tracks_crossing 0/1/0', 'unconnected_items 13/16/5', 'track_dangling: 3× item', 'unconnected_items: 4× item order'],
  'lab/zsh': ['clearance 6/7/6', 'unconnected_items 4/5/3', 'via_dangling: 1× item'],
  // 整塊板同一個網路、等距的格子：最小生成樹裡等長的邊 KiCad 選了另一條（筆數相同）。
  // 「item order」：unconnected 兩個項目的先後是 KiCad 三角化（Delaunay）邊的方向，同一列格子有的左先、有的右先；
  // 範例板上都一致，只有這種規則排列的實驗板看得出來。
  'lab/eps': ['unconnected_items 26/26/25', 'unconnected_items: 13× item order'],
  'lab/zeps': ['unconnected_items: 7× item order'],
  'lab/dp': ['unconnected_items: 1× item order'],
  'lab/dangle': ['unconnected_items 26/26/19', 'unconnected_items: 12× item order'],
  'lab/annular': ['unconnected_items 11/11/7', 'unconnected_items: 4× item order'],
  // 板邊：一個物件同時離兩段板邊太近時 KiCad 列的那段不一定是最近的（c13 列了 0.4713 的上緣而不是 0.2 的右緣；c22 等距時
  // 列了後一段），推定取決於它空間索引的走訪順序，筆數相同（DECISIONS D15-19）。
  'lab/edge': ['copper_edge_clearance 16/16/14', 'unconnected_items: 7× item order'],
  // KiCad 用 R-tree 的走訪順序決定每條走線報給哪個焊盤；四個相同的通道選了不同的焊盤（筆數相同）。
  'demos/multichannel/multichannel_mixer': ['clearance 12/12/7'],
  // 未佈線板的 ratsnest：等長邊的選擇與項目先後（筆數相同）。
  'demos/multichannel/multichannel_mixer-unrouted': ['unconnected_items 148/148/144', 'unconnected_items: 83× item order'],
  // 圓弧對覆銅：KiCad 的 actual 比真正的最近距離大 0.0001～0.03 mm（46 筆；推定它用的不是最近點），另有 3 筆直線走線
  // 對覆銅在第 4 位小數的進位不同。圓弧走線的位置（圓心取 0.1 µm）有 6 條、長度有 1 條與 KiCad 差 0.1 µm。
  // 絲印同時壓到兩段板邊：KiCad 列的是平行壓到的那段，我們列交叉的那段（J19，同 lab/edge 的板邊選擇）。
  'demos/jetson-agx-thor-baseboard/jetson-agx-thor-baseboard': ['silk_edge_clearance 10/10/9', 'clearance: 49× description', 'clearance: 6× pos', 'clearance: 1× item'],
  // 同一位置三個以上的孔：KiCad 每對的項目先後取決於它的空間索引。
  // 絲印同時壓到板邊直線與圓角：KiCad 列直線那段（J1、Module301／302 共 4 筆），我們列圓角（板邊選擇，筆數相同）。
  'demos/cm5_minima/CM5_MINIMA_3': ['silk_edge_clearance 17/17/13', 'holes_co_located: 1× item order'],
  // TrueType 字的筆畫粗細 KiCad 用字形輪廓推算，我們還沒有。
  'demos/tiny_tapeout/tinytapeout-demo': ['text_thickness 1/0/0'],
  // 長度規則的條件用 A.fromTo('IC14-*','IC13-*')（兩個焊盤之間那一段的長度），還沒有實作（DECISIONS D16-13）。
  'demos/vme-wren/vme-wren': ['length_out_of_range 34/0/0'],
};

async function diffs(root: ReturnType<typeof parse>, project: unknown, dru: string | undefined, answer: Answer): Promise<string[]> {
  const r = await runDrc(root, { project, dru });
  const mine = drcToKicadJson(r);
  // 規則行（.rpt）：drcToKicadJson 不輸出，這裡照順序補上
  mine.violations.forEach((v, i) => (v.rule = drcRuleLine(r.violations[i]!)));
  mine.unconnected_items.forEach((v, i) => (v.rule = drcRuleLine(r.unconnected[i]!)));
  const keep = (vs: KicadDrcViolation[]): KicadDrcViolation[] => vs.filter((v) => DRC_IMPLEMENTED.has(v.type));
  const oracle: KicadDrcJson = { ...mine, violations: keep(answer.violations.map(unpack)), unconnected_items: keep(answer.unconnected.map(unpack)) };
  const ours: KicadDrcJson = { ...mine, violations: keep(mine.violations), unconnected_items: keep(mine.unconnected_items) };
  const d = compareDrc(oracle, ours);
  const out: string[] = [];
  if (mine.ignored_checks.map((c) => c.key).join() !== answer.ignored.join()) out.push(`ignored_checks ${answer.ignored.join(',')} vs ${mine.ignored_checks.map((c) => c.key).join(',')}`);
  for (const s of d.perType) if (s.oracle !== s.matched || s.ours !== s.matched) out.push(`${s.type} ${s.oracle}/${s.ours}/${s.matched}`);
  const fm = new Map<string, number>();
  for (const f of d.fieldMismatch) {
    const kind = f.what.startsWith('item order') ? 'item order' : f.what.split(' ')[0]!;
    fm.set(`${f.type}: ${kind}`, (fm.get(`${f.type}: ${kind}`) ?? 0) + 1);
  }
  for (const [k, n] of fm) out.push(`${k.split(': ')[0]}: ${n}× ${k.split(': ')[1]}`);
  return out;
}

const read = (f: string): string | undefined => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : undefined);

describe('DRC vs kicad-cli 10.0.8: lab boards', () => {
  for (const key of Object.keys(answers).filter((k) => k.startsWith('lab/'))) {
    const name = key.slice(4);
    it(name, async () => {
      const base = path.join(FIX, name);
      const pro = read(`${base}.kicad_pro`);
      const got = await diffs(parse(read(`${base}.kicad_pcb`)!), pro ? JSON.parse(pro) : undefined, read(`${base}.kicad_dru`), answers[key]!);
      expect(got).toEqual(KNOWN[key] ?? []);
    });
  }
});

describe('DRC vs kicad-cli 10.0.8: example boards', () => {
  const root = corpusRoot();
  const HEAVY = ['jetson-agx-thor-baseboard', 'vme-wren', 'CM5_MINIMA_3'];
  for (const key of Object.keys(answers).filter((k) => k.startsWith('demos/') && (CORPUS_FULL || !HEAVY.some((h) => k.includes(h))))) {
    const base = root ? path.join(root, key) : '';
    it.skipIf(!root || !fs.existsSync(`${base}.kicad_pcb`))(key.slice(6), async () => {
      const pro = read(`${base}.kicad_pro`);
      const got = await diffs(parse(read(`${base}.kicad_pcb`)!), pro ? JSON.parse(pro) : undefined, read(`${base}.kicad_dru`), answers[key]!);
      expect(got).toEqual(KNOWN[key] ?? []);
    }, 300_000);
  }
});
