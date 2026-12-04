// 比對原理圖文字的方向與位置：kicad-cli 的 SVG（每段文字是 <g class="stroked-text"><desc>文字</desc>筆畫…</g>，
// 以筆畫外框為真實位置）與我們的 buildScene 文字元素（以估計字寬算外框）。
// 用法（在 packages/sch-tools 執行）：
//   node --experimental-transform-types --disable-warning=ExperimentalWarning --import ./tools/register.mjs tools/textcmp.mjs <專案目錄> <根檔名（不含副檔名）> [工作目錄]
// 輸出：每張圖紙的文字數、方向不符與位置相差 > 1 mm 的數量；SHOW=n 列出前 n 筆。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadProject } from './ercdiff-lib.mjs';
import { buildScene, parseMarkup, textWidth } from '../index.ts';

const cli = path.resolve(import.meta.dirname, '../../../../scripts/kicad-cli-docker.sh');
const [src, root, work = path.resolve(import.meta.dirname, '../../../node_modules/.cache/textcmp')] = process.argv.slice(2);
const dir = path.join(work, path.basename(src));
fs.rmSync(dir, { recursive: true, force: true });
fs.cpSync(src, dir, { recursive: true });
execFileSync(cli, ['sch', 'export', 'svg', '-o', 'svg', root + '.kicad_sch'], { cwd: dir, stdio: 'pipe' });
const { design } = loadProject(dir, root + '.kicad_sch');
const files = fs.readdirSync(path.join(dir, 'svg')).filter((f) => f.endsWith('.svg'));
const SHOW = Number(process.env.SHOW ?? 0);

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** KiCad 的文字：desc 與筆畫外框。 */
function kTexts(svg) {
  const out = [];
  for (const m of svg.matchAll(/<g class="stroked-text"><desc>([\s\S]*?)<\/desc>([\s\S]*?)<\/g>/g)) {
    const ps = [...m[2].matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g)].map((q) => [Number(q[1]), Number(q[2])]);
    if (ps.length === 0) continue;
    const xs = ps.map((p) => p[0]);
    const ys = ps.map((p) => p[1]);
    out.push({ text: parseMarkup(unesc(m[1])).text, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
  }
  return out;
}
/** 我們的文字外框（與畫布繪製相同的對齊規則）。 */
function ourBox(p) {
  const w = textWidth(p.text, p.size);
  const h = p.size;
  const span = (a, len, mode) => (mode === 'start' ? [a, a + len] : mode === 'end' ? [a - len, a] : [a - len / 2, a + len / 2]);
  const hm = p.h === 'left' ? 'start' : p.h === 'right' ? 'end' : 'mid';
  const vm = p.v === 'top' ? 'start' : p.v === 'bottom' ? 'end' : 'mid';
  if (p.angle === 90) {
    // 由下往上讀：文字方向 −y，文字的「下」是 +x
    const [y0, y1] = hm === 'start' ? [p.at.y - w, p.at.y] : hm === 'end' ? [p.at.y, p.at.y + w] : [p.at.y - w / 2, p.at.y + w / 2];
    const [x0, x1] = span(p.at.x, h, vm);
    return [x0, y0, x1, y1];
  }
  const [x0, x1] = span(p.at.x, w, hm);
  const [y0, y1] = span(p.at.y, h, vm);
  return [x0, y0, x1, y1];
}
const ctr = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
const vertical = (b) => b[3] - b[1] > b[2] - b[0];

let totalTexts = 0;
let totalOrient = 0;
let totalPos = 0;
let shown = 0;
const cats = new Map();
const catOf = (p) => `${p.layer}/${p.src?.head ?? '-'}`;
for (const inst of design.sheets) {
  const base = root + (inst.parent ? '-' + inst.namePath.split('/').filter(Boolean).join('-') : '');
  const f = files.find((x) => x === base + '.svg');
  if (!f) continue;
  const K = kTexts(fs.readFileSync(path.join(dir, 'svg', f), 'utf8'));
  const sc = buildScene(inst.doc, { instancePath: inst.instancePath });
  const mine = sc.prims.filter((p) => p.t === 'text' && p.layer !== 'frame').map((p) => ({ p, box: ourBox(p), used: false }));
  let orient = 0;
  let pos = 0;
  let n = 0;
  for (const k of K) {
    const kc = ctr(k.box);
    let best;
    let bd = Infinity;
    for (const m of mine) {
      if (m.used || m.p.text !== k.text) continue;
      const c = ctr(m.box);
      const d = Math.hypot(c[0] - kc[0], c[1] - kc[1]);
      if (d < bd) (bd = d), (best = m);
    }
    if (!best || bd > 20) continue; // 標題欄等我們沒有畫的文字
    best.used = true;
    n++;
    const kv = vertical(k.box);
    if (process.env.FIT && !kv && [...k.text].length > 2 && best.p.angle === 0) fs.appendFileSync(process.env.FIT, JSON.stringify({ t: k.text, size: best.p.size, kw: k.box[2] - k.box[0], kh: k.box[3] - k.box[1], ow: textWidth(k.text, best.p.size) }) + '\n');
    const mv = best.p.angle === 90;
    const multi = [...k.text].length > 1;
    const badO = multi && kv !== mv;
    const badP = bd > 1;
    if (badO) orient++;
    if (badP) pos++;
    { const c = catOf(best.p); const e = cats.get(c) ?? [0, 0, 0]; e[0]++; if (badO) e[1]++; if (badP) e[2]++; cats.set(c, e); }
    if ((badO || badP) && shown < SHOW && (!process.env.ONLY || catOf(best.p) === process.env.ONLY)) {
      shown++;
      const src = best.p.src;
      console.log(`  ${inst.namePath} ${badO ? 'ORIENT' : 'POS'} "${k.text}" layer=${best.p.layer} K=${kv ? 'V' : 'H'}@${kc.map((v) => v.toFixed(2))} ours=${mv ? 'V' : 'H'}@${ctr(best.box).map((v) => v.toFixed(2))} h=${best.p.h} v=${best.p.v} d=${bd.toFixed(2)} src=${src?.head}${src?.head === 'symbol' ? ' ' + (src.child('at')?.items.slice(1).join(' ') ?? '') + (src.child('mirror') ? ' mirror ' + src.child('mirror').argText(0) : '') : ''}`);
    }
  }
  totalTexts += n;
  totalOrient += orient;
  totalPos += pos;
}
for (const [c, [n, o, p]] of [...cats].sort()) if (o || p || process.env.ALL) console.log(`    ${c}: ${n} texts, orient ${o}, pos ${p}`);
console.log(`${path.basename(src)}: texts=${totalTexts} orientMismatch=${totalOrient} posOff>1mm=${totalPos}`);
