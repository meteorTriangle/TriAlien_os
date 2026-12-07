// 封裝場景與 `kicad-cli fp export svg`（KiCad 10.0.8）的比對（D14-2）：焊盤多邊形、線條與文字錨點的幾何。
// 需要 `WEBOS_TEST_KICAD_CLI` 與官方函式庫語料（`KICAD_CORPUS`，預設 ~/kicad-corpus）；沒設定就跳過。
import { describe, expect, it } from 'vitest';
import { FootprintDoc, padOutline } from '@webos/eda-core';
import { corpusRoot, fs, kicadCli, path, runKicadCli, sample, walk, workDir } from '@webos/eda-core/testing/env';
import { KICAD_DEFAULT_THEME } from '@webos/kicad-ui/color-theme';
import { arcPoints } from './canvas';
import { boardPalette } from './layers';
import { buildScene, type Prim } from './scene';

const cli = kicadCli();
const root = corpusRoot();
const LAYERS = ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.Paste', 'B.Paste', 'F.SilkS', 'B.SilkS', 'F.Fab', 'B.Fab', 'F.CrtYd', 'B.CrtYd', 'F.Adhes', 'B.Adhes', 'Dwgs.User', 'Cmts.User', 'Eco1.User', 'Eco2.User', 'Edge.Cuts', 'Margin', 'User.1', 'User.2', 'User.3', 'User.4', 'User.5', 'User.6', 'User.7', 'User.8', 'User.9'];

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}
const empty = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const add = (b: Box, x: number, y: number): void => {
  b.minX = Math.min(b.minX, x);
  b.minY = Math.min(b.minY, y);
  b.maxX = Math.max(b.maxX, x);
  b.maxY = Math.max(b.maxY, y);
};
const union = (a: Box, b: Box): Box => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) });
const isEmpty = (b: Box): boolean => !Number.isFinite(b.minX);

/** SVG 圓弧（端點參數式）轉成取樣點；KiCad 只寫絕對座標的 `M`、`L`、`A`、`Z`。 */
function svgArcPoints(x1: number, y1: number, rx: number, ry: number, large: boolean, sweep: boolean, x2: number, y2: number): [number, number][] {
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  let r = rx;
  const d2 = dx * dx + dy * dy;
  if (d2 > r * r) r = Math.sqrt(d2);
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (r * r - d2) / d2));
  const cx = (x1 + x2) / 2 + k * dy;
  const cy = (y1 + y2) / 2 - k * dx;
  const a1 = Math.atan2(y1 - cy, x1 - cx);
  let da = Math.atan2(y2 - cy, x2 - cx) - a1;
  if (sweep && da < 0) da += 2 * Math.PI;
  if (!sweep && da > 0) da -= 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(da) / 0.05));
  const out: [number, number][] = [];
  for (let i = 1; i <= n; i++) out.push([cx + r * Math.cos(a1 + (da * i) / n), cy + r * Math.sin(a1 + (da * i) / n)]);
  return out;
}

/** 路徑字串的所有頂點（弧線取樣）。 */
function coords(d: string): [number, number][] {
  const out: [number, number][] = [];
  let cx = 0;
  let cy = 0;
  for (const m of d.matchAll(/([MLAZ])([^MLAZ]*)/g)) {
    const n = (m[2] ?? '').match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    if (m[1] === 'M' || m[1] === 'L') {
      for (let i = 0; i + 1 < n.length; i += 2) {
        cx = n[i]!;
        cy = n[i + 1]!;
        out.push([cx, cy]);
      }
    } else if (m[1] === 'A') {
      for (let i = 0; i + 6 < n.length; i += 7) {
        const x2 = n[i + 5]!;
        const y2 = n[i + 6]!;
        out.push(...svgArcPoints(cx, cy, n[i]!, n[i + 1]!, n[i + 3] === 1, n[i + 4] === 1, x2, y2));
        cx = x2;
        cy = y2;
      }
    }
  }
  return out;
}

interface Geo {
  /** 色彩鍵 → 所有幾何（填色多邊形、圓、有寬度的線，含線寬一半）的外框聯集。 */
  union: Map<string, Box>;
  /** 色彩鍵 → 填色多邊形與圓的各別外框（用來逐個比對簡單焊盤）。 */
  elements: Map<string, Box[]>;
}
interface Svg extends Geo {
  texts: { text: string; x: number; y: number; length: number; size: number }[];
}

const grow = (m: Map<string, Box>, key: string, b: Box): void => void m.set(key, m.has(key) ? union(m.get(key)!, b) : b);
const pushEl = (m: Map<string, Box[]>, key: string, b: Box): void => void (m.get(key) ?? m.set(key, []).get(key)!).push(b);
const expand = (b: Box, d: number): Box => ({ minX: b.minX - d, minY: b.minY - d, maxX: b.maxX + d, maxY: b.maxY + d });

function parseSvg(svg: string): Svg {
  const un = new Map<string, Box>();
  const el = new Map<string, Box[]>();
  const texts: Svg['texts'] = [];
  // 去掉文字筆畫群組（`<g class="stroked-text">…</g>`），改記錄 `<text>` 的錨點
  const noText = svg.replace(/<g class="stroked-text">[\s\S]*?<\/g>/g, '');
  for (const m of noText.matchAll(/<text x="([^"]+)" y="([^"]+)"\s*textLength="([^"]+)" font-size="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g)) {
    texts.push({ x: Number(m[1]), y: Number(m[2]), length: Number(m[3]), size: Number(m[4]), text: m[5]!.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') });
  }
  const body = noText.replace(/<text[\s\S]*?<\/text>/g, '');
  // 群組是巢狀的（旋轉的文字會多包一層 `<g transform=…>`），所以用堆疊還原外層的樣式
  let strokeColor = '';
  let strokeW = 0;
  let groupFill = '';
  const stack: [string, number, string][] = [];
  for (const m of body.matchAll(/<g\b([^>]*)>|<path\b([^>]*?)\/>|<circle\b([^>]*?)\/>|<\/g>/g)) {
    const tag = m[0];
    if (tag.startsWith('<g')) {
      stack.push([strokeColor, strokeW, groupFill]);
      const gs = m[1] ?? '';
      if (/style=/.test(gs)) {
        const sc = /stroke:(#[0-9A-Fa-f]{6})/.exec(gs);
        strokeColor = sc && /fill:none/.test(gs) ? sc[1]!.toUpperCase() : '';
        strokeW = Number(/stroke-width:([0-9.]+)/.exec(gs)?.[1] ?? 0);
        const gf = /fill:(#[0-9A-Fa-f]{6}); fill-opacity:([0-9.]+);\s*stroke:none;(?!fill-rule)/.exec(gs);
        groupFill = gf ? gf[1]!.toUpperCase() : '';
      }
    } else if (tag === '</g>') {
      [strokeColor, strokeW, groupFill] = stack.pop() ?? ['', 0, ''];
    } else if (tag.startsWith('<path')) {
      const attrs = m[2] ?? '';
      const style = /style="([^"]*)"/.exec(attrs)?.[1] ?? '';
      const d = /\bd="([^"]*)"/.exec(attrs)?.[1] ?? '';
      const fill = /fill:(#[0-9A-Fa-f]{6}); fill-opacity:([0-9.]+)/.exec(style);
      const stroke = /stroke:(#[0-9A-Fa-f]{6})/.exec(style);
      const pts = coords(d);
      if (pts.length === 0) continue;
      const b = empty();
      for (const [x, y] of pts) add(b, x, y);
      if (fill && /stroke:none/.test(style)) {
        const key = fill[1]!.toUpperCase();
        // 同色的多個封閉輪廓可能寫在同一個 path 裡（`M … Z M … Z`）；孔洞是被包含的子輪廓，只留最外面的
        const subs = d.split(/(?=M)/).map((sd) => {
          const sb = empty();
          for (const [x, y] of coords(sd)) add(sb, x, y);
          return sb;
        }).filter((sb) => !isEmpty(sb));
        const outer = subs.filter((a, i) => !subs.some((c, j) => j !== i && c.minX <= a.minX + 1e-6 && c.minY <= a.minY + 1e-6 && c.maxX >= a.maxX - 1e-6 && c.maxY >= a.maxY - 1e-6 && (c.maxX - c.minX) * (c.maxY - c.minY) > (a.maxX - a.minX) * (a.maxY - a.minY) + 1e-9));
        for (const ob of outer) {
          if (Math.max(ob.maxX - ob.minX, ob.maxY - ob.minY) < 0.05) continue; // 零長度的線（點）
          pushEl(el, key, ob);
          grow(un, key, ob);
        }
      } else {
        const w = Number(/stroke-width:([0-9.]+)/.exec(style)?.[1] ?? strokeW);
        const key = (stroke ? stroke[1]! : strokeColor).toUpperCase();
        if (key === '') continue;
        grow(un, key, expand(b, w / 2));
        // 有填色又有描邊的封閉輪廓（fp_rect / fp_poly 的 fill yes 且線寬 > 0）：外框不含描邊，與我們的填色圖元對照
        if (fill && stroke && Math.max(b.maxX - b.minX, b.maxY - b.minY) >= 0.05) pushEl(el, fill[1]!.toUpperCase(), b);
      }
    } else if (tag.startsWith('<circle')) {
      const a = m[3] ?? '';
      const cx = Number(/cx="([^"]+)"/.exec(a)?.[1]);
      const cy = Number(/cy="([^"]+)"/.exec(a)?.[1]);
      const r = Number(/\br="([^"]+)"/.exec(a)?.[1]);
      if (!Number.isFinite(cx)) continue;
      const b = { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r };
      if (groupFill !== '') {
        pushEl(el, groupFill, b);
        grow(un, groupFill, b);
      } else if (strokeColor !== '') grow(un, strokeColor, expand(b, strokeW / 2));
    }
  }
  return { union: un, elements: el, texts };
}

/** SVG 繪圖器對有寬度的線不套透明度（橢圓焊盤的阻焊是不透明的），所以只用顏色當鍵。 */
const colorKey = (p: { color: string }): string => p.color.toUpperCase();
const SIMPLE = new Set(['rect', 'roundrect', 'circle']);

/** 我們的場景：與 SVG 同樣的兩種彙整。 */
function ours(prims: Prim[]): Geo & { simple: boolean } {
  const un = new Map<string, Box>();
  const el = new Map<string, Box[]>();
  let simple = true;
  for (const p of prims) {
    if (p.kind === 'pad') {
      if (!SIMPLE.has(p.geom.shape) || p.pad.type === 'np_thru_hole') simple = false;
      const b = empty();
      for (const poly of padOutline(p.geom)) for (const q of poly) add(b, q.x, q.y);
      pushEl(el, colorKey(p), b);
      grow(un, colorKey(p), b);
    } else if (p.kind === 'hole') {
      const rad = (p.angle * Math.PI) / 180;
      const hw = (p.w * Math.abs(Math.cos(rad)) + p.h * Math.abs(Math.sin(rad))) / 2;
      const hh = (p.w * Math.abs(Math.sin(rad)) + p.h * Math.abs(Math.cos(rad))) / 2;
      const b = { minX: p.at.x - hw, minY: p.at.y - hh, maxX: p.at.x + hw, maxY: p.at.y + hh };
      grow(un, p.ring ? '#FFFFFF' : '#000000', b);
    } else if (p.kind === 'poly' || p.kind === 'circle' || p.kind === 'arc') {
      const b = empty();
      if (p.kind === 'poly') for (const q of p.pts) add(b, q.x, q.y);
      else if (p.kind === 'circle') {
        add(b, p.c.x - p.r, p.c.y - p.r);
        add(b, p.c.x + p.r, p.c.y + p.r);
      } else {
        for (const q of arcPoints(p.arc.start, p.arc.mid, p.arc.end)) add(b, q.x, q.y);
      }
      // SVG 繪圖器的特例：半徑小於線寬一半的空心圓會被畫成半徑 r＋w/2 的圓再描邊 w（外緣 r＋w，SLA704XM 的 r=0.01、w=0.12 → 0.13）；
      // 圖形本身的範圍是 r＋w/2，編輯器畫的是後者，所以只在比對時模擬繪圖器
      grow(un, colorKey(p), expand(b, p.kind === 'circle' && !p.fill && p.r < p.width / 2 - 1e-6 ? p.width : p.width / 2));
      if ((p.kind === 'poly' || p.kind === 'circle') && p.fill) {
        const fk = colorKey(p);
        // SVG 的填色圓是 `<circle r=半徑+線寬/2>`（描邊併進半徑）；多邊形則是不含描邊的路徑
        const eb = p.kind === 'circle' ? expand(b, p.width / 2) : b;
        pushEl(el, fk, eb);
        grow(un, fk, eb);
      }
    }
  }
  return { union: un, elements: el, simple };
}

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

/** 已知、已查明原因而不比對的封裝（整個官方庫 15,468 個只有這一個）。 */
const KNOWN: Record<string, string> = {
  // F.Mask 的兩個 fp_poly 自交（第一個多邊形的右上角有 (17.49,-0.05) 與 (17.51,-0.01) 兩個互相穿過的頂點）；
  // kicad-cli 先簡化多邊形，外框頂邊是 -0.01 而不是 -0.05、右緣 17.50 而不是 17.51；我們保留原頂點（外框差 0.04 mm，沒有做多邊形簡化）
  'Astrocast_AST50127-00': 'self-intersecting F.Mask polygon',
};

describe.skipIf(!cli || !root)('kicad-cli oracle: footprint scene vs fp export svg', () => {
  const files = root ? walk(path.join(root, 'footprints'), (n) => n.endsWith('.kicad_mod')) : [];
  it('pad polygons, strokes and text anchors agree on a sample of the official library', () => {
    const want = Number(process.env.FP_SVG_SAMPLES ?? 60);
    const picked = sample(files, Math.max(1, Math.floor(files.length / want))).slice(0, want + 20);
    const dir = workDir('fp-svg');
    const lib = path.join(dir, 'lib.pretty');
    fs.mkdirSync(lib, { recursive: true });
    fs.mkdirSync(path.join(dir, 'out'), { recursive: true });
    const byName = new Map<string, string>();
    for (const f of picked) {
      const name = path.basename(f, '.kicad_mod');
      if (byName.has(name)) continue;
      byName.set(name, f);
      fs.copyFileSync(f, path.join(lib, `${name}.kicad_mod`));
    }
    runKicadCli(dir, ['fp', 'export', 'svg', '-o', 'out', '--layers', LAYERS.join(','), 'lib.pretty']);
    const pal = boardPalette(KICAD_DEFAULT_THEME.board as Record<string, unknown>);
    const bad: string[] = [];
    const padKeys = new Set(['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.Paste', 'B.Paste'].map((l) => pal.layers[l]!.hex.toUpperCase()));
    let compared = 0;
    for (const [name, file] of byName) {
      const svgFile = path.join(dir, 'out', `${name}.svg`);
      if (!fs.existsSync(svgFile)) continue;
      const svg = parseSvg(fs.readFileSync(svgFile, 'utf8'));
      const doc = FootprintDoc.parse(fs.readFileSync(file, 'utf8'));
      const mine = ours(buildScene(doc.shape(), { palette: pal, showPadNumbers: false }).prims);
      if (process.env.FP_SVG_DEBUG?.split(',').includes(name)) fs.writeFileSync(path.join(process.env.FP_SVG_DEBUG_DIR ?? dir, `${name}.dbg.json`), JSON.stringify({ svg: [...svg.elements], svgU: [...svg.union], mine: [...mine.elements], mineU: [...mine.union] }));
      // 對齊：取「讓最多個焊盤／填色外框左上角重合」的位移（SVG 的原點由 KiCad 的邊界框決定，含我們沒有的文字範圍）
      const votes = new Map<string, number>();
      for (const [key, sbs] of svg.elements) {
        if (key === '#FFFFFF' || key === '#000000') continue;
        for (const sb of sbs) {
          for (const mb of mine.elements.get(key) ?? []) {
            if (!near(sb.maxX - sb.minX, mb.maxX - mb.minX, 0.02) || !near(sb.maxY - sb.minY, mb.maxY - mb.minY, 0.02)) continue;
            const k = `${(sb.minX - mb.minX).toFixed(2)},${(sb.minY - mb.minY).toFixed(2)}`;
            votes.set(k, (votes.get(k) ?? 0) + 1);
          }
        }
      }
      let dx = 0;
      let dy = 0;
      let best = 0;
      // 位置在 0.01 mm 的捨入邊界上會被分到相鄰的桶；計分時把 ±0.02 的鄰桶也算進來
      const cell = (k: string): [number, number] => k.split(',').map(Number) as [number, number];
      const scored: { dx: number; dy: number; score: number }[] = [];
      for (const [k] of votes) {
        const [kx, ky] = cell(k);
        let score = 0;
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) score += votes.get(`${(kx + i / 100).toFixed(2)},${(ky + j / 100).toFixed(2)}`) ?? 0;
        scored.push({ dx: kx, dy: ky, score });
      }
      best = scored.reduce((m, c) => Math.max(m, c.score), 0);
      // 週期性排列的焊盤（等間距的一排）會有好幾個得票接近的位移；在得票最高的幾個裡，用各色聯集外框的誤差挑出真正的那個
      const unionErr = (sx: number, sy: number): number => {
        let e = 0;
        for (const [key, sb] of svg.union) {
          const mb = mine.union.get(key);
          if (!mb || !padKeys.has(key)) continue;
          e += Math.abs(sb.minX - mb.minX - sx) + Math.abs(sb.minY - mb.minY - sy) + Math.abs(sb.maxX - mb.maxX - sx) + Math.abs(sb.maxY - mb.maxY - sy);
        }
        return e;
      };
      let bestErr = Infinity;
      for (const c of scored.sort((a, b) => b.score - a.score).slice(0, 40)) {
        const e = unionErr(c.dx, c.dy);
        if (e < bestErr) {
          bestErr = e;
          [dx, dy] = [c.dx, c.dy];
        }
      }
      if (best === 0) {
        let sAll = empty();
        let mAll = empty();
        for (const [key, bb] of svg.union) {
          const mb = mine.union.get(key);
          if (!mb || key === '#FFFFFF' || key === '#000000') continue;
          sAll = union(sAll, bb);
          mAll = union(mAll, mb);
        }
        if (isEmpty(sAll) || isEmpty(mAll)) continue;
        dx = sAll.minX - mAll.minX;
        dy = sAll.minY - mAll.minY;
      }
      compared++;
      const problems: string[] = [];
      const fmt = (b: Box): string => [b.minX, b.minY, b.maxX, b.maxY].map((v) => v.toFixed(2)).join(',');
      for (const [key, sb] of svg.union) {
        if (key === '#FFFFFF' || key === '#000000') continue;
        const mb = mine.union.get(key);
        if (!mb) {
          problems.push(`${key}: only svg ${fmt(sb)}`);
          continue;
        }
        const tol = 0.03;
        if (!(near(sb.minX, mb.minX + dx, tol) && near(sb.minY, mb.minY + dy, tol) && near(sb.maxX, mb.maxX + dx, tol) && near(sb.maxY, mb.maxY + dy, tol))) problems.push(`${key}: svg ${fmt(sb)} vs ours ${fmt({ minX: mb.minX + dx, minY: mb.minY + dy, maxX: mb.maxX + dx, maxY: mb.maxY + dy })}`);
      }
      for (const key of mine.union.keys()) if (key !== '#FFFFFF' && key !== '#000000' && !svg.union.has(key)) problems.push(`${key}: only ours`);
      // 簡單焊盤（矩形、圓角矩形、圓）：逐個外框比對
      if (mine.simple && problems.length === 0) {
        for (const [key, sb] of svg.elements) {
          if (!padKeys.has(key)) continue;
          const mb = mine.elements.get(key) ?? [];
          // 逐個配對：每個 SVG 外框要在我們的外框裡找到四邊都差不到 0.03 mm 的另一個
          const left = mb.map((b) => ({ minX: b.minX + dx, minY: b.minY + dy, maxX: b.maxX + dx, maxY: b.maxY + dy }));
          if (sb.length !== left.length) {
            problems.push(`${key}: ${sb.length} svg vs ${left.length} ours`);
            continue;
          }
          for (const e of sb) {
            const i = left.findIndex((c) => near(e.minX, c.minX, 0.03) && near(e.minY, c.minY, 0.03) && near(e.maxX, c.maxX, 0.03) && near(e.maxY, c.maxY, 0.03));
            if (i < 0) {
              problems.push(`${key}: element ${fmt(e)} has no match in ours`);
              break;
            }
            left.splice(i, 1);
          }
        }
      }
      if (problems.length > 0 && !KNOWN[name]) bad.push(`${name}: ${problems.slice(0, 3).join(' ; ')}`);
    }
    expect(compared).toBeGreaterThan(20);
    expect(bad.slice(0, 60)).toEqual([]);
  }, 3_600_000);
});
