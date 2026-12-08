// 電路板場景與 `kicad-cli pcb export svg`（KiCad 10.0.8）的比對（D15-1）：每一層的外框聯集、填色圖元（焊盤、過孔、覆銅填充）
// 逐個比對，以及絲印／Fab 文字的中心。SVG 的座標就是板座標（mm），不需要對齊。
// 板子：fixtures/closeup（rec-pcb3 存回的檔）、同一塊板把 P1 轉 180°（文字保持正向），以及 KiCad 範例專案的幾塊板
// （`KICAD_CORPUS/demos`）。需要 `WEBOS_TEST_KICAD_CLI`；沒設定就跳過。
import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { corpusRoot, env, fs, kicadCli, path, runKicadCli, walk, workDir } from '@webos/eda-core/testing/env';
import { LINE_PITCH, textCorners, textLines, type Prim } from '@webos/fp-editor';
import { add, coords, empty, expand, isEmpty, near, ours, parseSvg, union, type Box } from '@webos/fp-editor/svg-oracle';
import { KICAD_DEFAULT_THEME } from '@webos/kicad-ui/color-theme';
import { boardMargins, buildBoardScene, FlashIndex, pcbPalette, viaLayers } from './scene';

const cli = kicadCli();
const root = corpusRoot();
const pal = pcbPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);

/** KiCad 預設的層顯示名稱（板檔沒寫使用者名稱時，SVG 檔名用這個）。 */
const DISPLAY: Record<string, string> = {
  'F.SilkS': 'F.Silkscreen',
  'B.SilkS': 'B.Silkscreen',
  'F.CrtYd': 'F.Courtyard',
  'B.CrtYd': 'B.Courtyard',
  'F.Adhes': 'F.Adhesive',
  'B.Adhes': 'B.Adhesive',
  'Dwgs.User': 'User.Drawings',
  'Cmts.User': 'User.Comments',
  'Eco1.User': 'User.Eco1',
  'Eco2.User': 'User.Eco2',
};
const PLOT = ['F.SilkS', 'B.SilkS', 'F.Fab', 'B.Fab', 'F.CrtYd', 'B.CrtYd', 'F.Mask', 'B.Mask', 'F.Paste', 'B.Paste', 'Edge.Cuts'];

type TextPrim = Extract<Prim, { kind: 'text' }>;
interface SvgText {
  text: string;
  box: Box;
  /** 第一筆到最後一筆的方向（兩個字以上）：字的先後順序。 */
  dir?: { x: number; y: number };
}

/** `<g class="stroked-text"><desc>…</desc>…</g>`：每段文字的筆畫外框與字的先後方向。 */
function strokedTexts(svg: string): SvgText[] {
  const out: SvgText[] = [];
  for (const m of svg.matchAll(/<g class="stroked-text"><desc>([\s\S]*?)<\/desc>([\s\S]*?)<\/g>/g)) {
    const b = empty();
    const centers: { x: number; y: number }[] = [];
    for (const d of m[2]!.matchAll(/\bd="([^"]*)"/g)) {
      const pts = coords(d[1]!);
      for (const [x, y] of pts) add(b, x, y);
      if (pts.length) centers.push({ x: pts.reduce((s, q) => s + q[0], 0) / pts.length, y: pts.reduce((s, q) => s + q[1], 0) / pts.length });
    }
    const text = m[1]!.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
    if (isEmpty(b)) continue;
    const a = centers[0];
    const z = centers[centers.length - 1];
    out.push({ text, box: b, dir: [...text.trim()].length >= 2 && a && z ? { x: z.x - a.x, y: z.y - a.y } : undefined });
  }
  return out;
}

const contains = (outer: Box, inner: Box, tol: number): boolean => inner.minX >= outer.minX - tol && inner.minY >= outer.minY - tol && inner.maxX <= outer.maxX + tol && inner.maxY <= outer.maxY + tol;

/** 文字的估計範圍（字寬用 layoutText，不是 Newstroke）外擴 `m`。 */
function textBox(p: TextPrim, m: number): Box {
  const b = empty();
  for (const q of textCorners(p.text, p.at.x, p.at.y, p.w, p.h, p.angle, p.justify, p.mirror)) add(b, q.x, q.y);
  return expand(b, m);
}

/**
 * SVG 的一段筆畫文字與我們的文字圖元是否相符（相符回傳空字串，否則回傳原因）。字寬不比（我們的字寬是估計的），所以：
 * 水平方向比對錨點那一側（left：起點；right：終點；center：中點）；垂直方向比對 top／bottom／中線；多行文字依行號推算；
 * 字的先後方向要與閱讀方向一致（鏡像時相反）。非 90° 倍數的角度只要求錨點落在筆畫外框附近。
 */
function textMismatch(p: TextPrim, t: SvgText): string {
  const lines = textLines(p.text);
  const li = lines.indexOf(t.text);
  const th = (p.angle * Math.PI) / 180;
  let u = { x: Math.cos(th), y: -Math.sin(th) };
  if (p.mirror) u = { x: -u.x, y: -u.y };
  const v = { x: Math.sin(th), y: Math.cos(th) };
  if (t.dir && Math.hypot(t.dir.x, t.dir.y) > 1e-6 && t.dir.x * u.x + t.dir.y * u.y <= 0) return `reads backwards (angle ${p.angle}${p.mirror ? ' mirror' : ''})`;
  if (Math.abs(Math.sin(2 * th)) > 1e-6) return contains(expand(t.box, Math.max(p.w, p.h)), { minX: p.at.x, minY: p.at.y, maxX: p.at.x, maxY: p.at.y }, 0) ? '' : 'anchor away';
  const cs = [[t.box.minX, t.box.minY], [t.box.maxX, t.box.minY], [t.box.maxX, t.box.maxY], [t.box.minX, t.box.maxY]] as const;
  const us = cs.map(([x, y]) => (x - p.at.x) * u.x + (y - p.at.y) * u.y);
  const vs = cs.map(([x, y]) => (x - p.at.x) * v.x + (y - p.at.y) * v.y);
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const h = p.justify.includes('left') ? u0 : p.justify.includes('right') ? u1 : (u0 + u1) / 2;
  // 開頭／結尾的空白也佔字寬（右對齊的 "5V " 字的右緣離錨點一個空白寬）
  const lead = t.text.length - t.text.trimStart().length;
  const trail = t.text.length - t.text.trimEnd().length;
  const blank = (p.justify.includes('left') ? lead : p.justify.includes('right') ? trail : (lead + trail) / 2) * 1.3 * p.w;
  if (Math.abs(h) > Math.max(0.2, 0.4 * p.w) + p.thickness / 2 + blank) return `h ${h.toFixed(2)} (${p.justify.join(' ') || 'center'})`;
  const n = lines.length;
  const pitch = LINE_PITCH * p.h;
  const vc = (v0 + v1) / 2;
  let want: number;
  let got: number;
  if (p.justify.includes('top')) [want, got] = [li * pitch, v0];
  else if (p.justify.includes('bottom')) [want, got] = [-(n - 1 - li) * pitch, v1];
  else [want, got] = [(li - (n - 1) / 2) * pitch, vc];
  return Math.abs(got - want) <= (n > 1 ? 0.7 : 0.5) * p.h ? '' : `v ${(got - want).toFixed(2)}`;
}

interface Result {
  layers: number;
  elements: number;
  texts: number;
  problems: string[];
}

function compareBoard(name: string, text: string): Result {
  const dir = workDir(`pcb-svg-${name}`);
  fs.writeFileSync(path.join(dir, 'b.kicad_pcb'), text);
  const doc = BoardDoc.parse(text);
  const board = doc.shape();
  const plotted = [...board.copperLayers, ...PLOT];
  runKicadCli(dir, ['pcb', 'export', 'svg', '--mode-multi', '-o', 'out', '--exclude-drawing-sheet', '--layers', plotted.join(','), 'b.kicad_pcb']);
  const scene = buildBoardScene(board, { palette: pal, root: doc.root, ...boardMargins(doc.root), padClearance: false, objects: { ratsnest: false, anchors: false }, expandTextVars: true });
  const flash = new FlashIndex(board);
  const res: Result = { layers: 0, elements: 0, texts: 0, problems: [] };
  const fmt = (b: Box): string => [b.minX, b.minY, b.maxX, b.maxY].map((v) => v.toFixed(3)).join(',');
  const boxNear = (a: Box, b: Box, tol: number): boolean => near(a.minX, b.minX, tol) && near(a.minY, b.minY, tol) && near(a.maxX, b.maxX, tol) && near(a.maxY, b.maxY, tol);
  for (const layer of plotted) {
    const def = board.layers.find((l) => l.name === layer);
    const file = path.join(dir, 'out', `b-${(def?.userName ?? DISPLAY[layer] ?? layer).replace(/[./\\:]/g, '_')}.svg`);
    if (!fs.existsSync(file)) {
      res.problems.push(`${layer}: no svg (${path.basename(file)})`);
      continue;
    }
    const raw = fs.readFileSync(file, 'utf8');
    const svg = parseSvg(raw);
    const key = pal.layers[layer]!.hex.toUpperCase();
    // 我們的圖元：這一層、繪圖會輸出的（覆銅外框與斜線、間距外框只在畫面上）；過孔在每個有銅環的銅層畫實心圓
    const mine: Prim[] = scene.prims.filter((p) => p.layer === layer && !(p.node?.head === 'zone' && p.kind === 'poly' && !p.fill));
    if (layer.endsWith('.Cu'))
      for (const v of board.vias) if (viaLayers(v, board.copperLayers).includes(layer) && flash.via(v, layer)) mine.push({ kind: 'circle', layer, color: pal.layers[layer]!.hex, alpha: 1, c: v.at, r: v.size / 2, width: 0, fill: true });
    const geo = ours(mine);
    const texts = mine.filter((p): p is TextPrim => p.kind === 'text');
    // 繪圖器把 knockout 文字與 TrueType 字型的文字畫成填色多邊形：這些文字範圍內的填色圖元不逐個比對
    const filledText = texts.filter((p) => p.knockout || !!p.node?.child('effects')?.child('font')?.child('face')).map((p) => {
      // TrueType 字（例如等寬的 FreeMono）的字寬與 layoutText 差很多：範圍再左右各放寬四成
      const b = textBox(p, 1.5 * p.h);
      const m = 0.4 * Math.max(b.maxX - b.minX, b.maxY - b.minY);
      return expand(b, m);
    });
    const inFilledText = (b: Box): boolean => filledText.some((r) => contains(r, b, 0.05));
    // 描邊圖元（線、弧、空心圓）：繪圖器把零長度的線與很小的圓畫成實心點
    const strokes = mine.flatMap((p) => ((p.kind === 'poly' && !p.fill && p.width > 0) || p.kind === 'arc' || (p.kind === 'circle' && !p.fill) ? [{ box: expand(ours([p]).union.values().next().value!, 0.01), w: p.width }] : []));
    res.layers++;
    const sb = svg.union.get(key);
    const mb = geo.union.get(key);
    if (!sb !== !mb) {
      if (!(sb && inFilledText(sb))) res.problems.push(`${layer}: ${sb ? 'only svg' : 'only ours'} ${fmt((sb ?? mb)!)}`);
    } else if (sb && mb && !boxNear(sb, mb, 0.03)) {
      const withText = filledText.reduce(union, mb);
      if (!(contains(withText, sb, 0.03) && contains(sb, mb, 0.03))) res.problems.push(`${layer}: union svg ${fmt(sb)} vs ours ${fmt(mb)}`);
    }
    // 填色圖元：SVG 的每一個都要在我們這邊找到；我們多出來的只能是 SVG 用描邊畫的橢圓焊盤
    // 0.05 mm 以下的我們這邊可以多（KiCad 不一定畫），但 SVG 有的照樣要對上（vme-wren 有 0.025 mm 的圓形焊盤）
    const left = [...(geo.elements.get(key) ?? [])];
    for (const e of svg.elements.get(key) ?? []) {
      const i = left.findIndex((c) => boxNear(e, c, 0.03));
      if (i >= 0) {
        left.splice(i, 1);
        res.elements++;
      } else if (inFilledText(e) || strokes.some((r) => Math.max(e.maxX - e.minX, e.maxY - e.minY) <= Math.max(0.5, r.w + 0.05) && contains(r.box, e, 0.02))) res.elements++;
      else res.problems.push(`${layer}: svg element ${fmt(e)} not in ours`);
    }
    const ovals = mine.filter((p) => p.kind === 'pad' && p.geom.shape === 'oval').length;
    left.splice(0, left.length, ...left.filter((b) => Math.max(b.maxX - b.minX, b.maxY - b.minY) >= 0.05));
    if (left.length > ovals) res.problems.push(`${layer}: ${left.length - ovals} of our elements not in svg, e.g. ${fmt(left[0]!)}`);
    // 文字：筆畫外框依對齊方式比對錨點那一側，字的先後方向比對閱讀方向（含鏡像）
    for (const t of strokedTexts(raw)) {
      const cand = texts.filter((p) => textLines(p.text).includes(t.text));
      const why = cand.map((p) => textMismatch(p, t));
      if (why.some((w) => w === '')) res.texts++;
      else res.problems.push(`${layer}: text "${t.text}" at ${fmt(t.box)} ${cand.length ? why.join(' | ') : 'missing'}`);
    }
  }
  if (env('PCB_SVG_DEBUG')) console.log(name, JSON.stringify({ layers: res.layers, elements: res.elements, texts: res.texts, problems: res.problems.slice(0, 20) }));
  return res;
}

const fixture = (): string => fs.readFileSync(new URL('./fixtures/closeup.kicad_pcb', import.meta.url).pathname, 'utf8');

describe.skipIf(!cli)('kicad-cli oracle: board scene vs pcb export svg', () => {
  it('closeup board (rec-pcb3)', () => {
    const r = compareBoard('closeup', fixture());
    expect(r.problems).toEqual([]);
    expect(r.elements).toBeGreaterThan(20);
    expect(r.texts).toBeGreaterThanOrEqual(7);
  }, 600_000);

  // Keep upright 的實測（字的先後方向由 textMismatch 比對）：P1 轉 180°、P1 的 Reference 改左對齊、加 (unlocked yes)；
  // 背面的 B1 轉 210°（鏡像文字），以及再加 (unlocked yes)
  const r180 = (): string => fixture().replace('(at 95 106)', '(at 95 106 180)').replace('(at 0 -1.5 0)', '(at 0 -1.5 180)').replace('(at 0 1.5 0)', '(at 0 1.5 180)');
  const [head, tail] = r180().split('"Reference" "P1"') as [string, string];
  const variants: Record<string, string> = {
    r180: r180(),
    'r180-left': `${head}"Reference" "P1"${tail.replace('(thickness 0.15)\n\t\t\t\t)', '(thickness 0.15)\n\t\t\t\t)\n\t\t\t\t(justify left)')}`,
    'r180-unlocked': r180().replace('(at 0 -1.5 180)', '(at 0 -1.5 180)\n\t\t\t(unlocked yes)'),
    back210: fixture().replace('(at 108 104 30)', '(at 108 104 210)').replace('(at 0 -1.8 30)', '(at 0 -1.8 210)').replace('(at 0 1.8 30)', '(at 0 1.8 210)'),
    'back210-unlocked': fixture().replace('(at 108 104 30)', '(at 108 104 210)').replace('(at 0 -1.8 30)', '(at 0 -1.8 210)\n\t\t\t(unlocked yes)'),
  };
  for (const [name, text] of Object.entries(variants)) {
    it(`closeup variant ${name}`, () => {
      expect(text).not.toBe(fixture());
      const r = compareBoard(name, text);
      expect(r.problems).toEqual([]);
      expect(r.texts).toBeGreaterThanOrEqual(7);
    }, 600_000);
  }

  // 範例專案裡的每一塊板（KICAD_CORPUS/demos）；超過 10 MB 的兩塊（vme-wren、jetson）要 PCB_SVG_ALL=1 才跑；
  // PCB_SVG_DEMOS=名稱,名稱 只跑其中幾塊
  const only = env('PCB_SVG_DEMOS')?.split(',');
  const demos = root
    ? walk(path.join(root, 'demos'), (n) => n.endsWith('.kicad_pcb')).filter((f) => (only ? only.some((o) => f.includes(o)) : env('PCB_SVG_ALL') || fs.statSync(f).size < 10_000_000))
    : [];
  for (const file of demos) {
    const name = path.basename(file, '.kicad_pcb');
    it(`demo ${file.slice(path.join(root!, 'demos').length + 1)}`, () => {
      const r = compareBoard(name, fs.readFileSync(file, 'utf8'));
      expect(r.problems.slice(0, 40)).toEqual([]);
    }, 1_200_000);
  }
});
