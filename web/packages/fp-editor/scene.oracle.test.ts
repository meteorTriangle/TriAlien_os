// 封裝場景與 `kicad-cli fp export svg`（KiCad 10.0.8）的比對（D14-2）：焊盤多邊形、線條與文字錨點的幾何。
// 需要 `WEBOS_TEST_KICAD_CLI` 與官方函式庫語料（`KICAD_CORPUS`，預設 ~/kicad-corpus）；沒設定就跳過。
import { describe, expect, it } from 'vitest';
import { FootprintDoc } from '@webos/eda-core';
import { corpusRoot, fs, kicadCli, path, runKicadCli, sample, walk, workDir } from '@webos/eda-core/testing/env';
import { KICAD_DEFAULT_THEME } from '@webos/kicad-ui/color-theme';
import { empty, isEmpty, near, ours, parseSvg, union, type Box } from './svg-oracle';
import { boardPalette } from './layers';
import { buildScene } from './scene';

const cli = kicadCli();
const root = corpusRoot();
const LAYERS = ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'F.Paste', 'B.Paste', 'F.SilkS', 'B.SilkS', 'F.Fab', 'B.Fab', 'F.CrtYd', 'B.CrtYd', 'F.Adhes', 'B.Adhes', 'Dwgs.User', 'Cmts.User', 'Eco1.User', 'Eco2.User', 'Edge.Cuts', 'Margin', 'User.1', 'User.2', 'User.3', 'User.4', 'User.5', 'User.6', 'User.7', 'User.8', 'User.9'];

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
