#!/usr/bin/env node
// 15-D2 條碼對照（web/packages/barcode/fixtures/kicad10-symbols.json 的產生方式）：只看 KiCad 10.0.8 的輸出。
//
// 1. board <cases.json> <out.kicad_pcb>
//    把一組條碼（{x, y, w, h, text, type, ecc?, a?, layer?, th?, hide?, ko?}）放到 closeup 板上（每個條碼各佔一格、互不重疊）。
// 2. 用 kicad-cli（scripts/kicad-cli-docker.sh）匯出絲印層 SVG：
//    pcb export svg --layers F.Silkscreen --mode-single --exclude-drawing-sheet -o out.svg out.kicad_pcb
// 3. extract <out.svg> <cases.json> <out.json>
//    把每個條碼範圍內的多邊形（evenodd）取樣回模組格：二維碼找「模組中心」與「偏 ±0.3 模組」取樣都一致的最小格數
//    （QR／Micro QR 為正方形，Data Matrix 可為長方形、邊長偶數）；一維碼沿中線取樣，模組寬＝邊緣間距的最小值。
//    輸出 {symbols: [{kind, text, ecc?, rows: ['0101…', …]}]}，可直接併入 fixture。
//
// 條碼要轉 0°、放正面、不顯示文字、不 knockout，取樣才準（symbol 撐滿 size、沒有空白邊，見 DECISIONS D15-10）。
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = path.join(__dirname, '../../web/packages/pcb-core/fixtures/edit/gui/base.kicad_pcb');

function board(casesFile, outFile) {
  const base = fs.readFileSync(BASE, 'utf8').split('\n');
  const head = base.slice(0, base.findIndex((l) => l.startsWith('\t(footprint'))).join('\n');
  const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
  let uid = 1;
  const u = () => `00000000-0000-4000-8000-${String(uid++).padStart(12, '0')}`;
  const q = (s) => JSON.stringify(s);
  const body = cases.map(
    (c) => `\t(barcode
\t\t(at ${c.x} ${c.y} ${c.a ?? 0})
\t\t(layer "${c.layer ?? 'F.SilkS'}")
\t\t(uuid "${u()}")
\t\t(size ${c.w} ${c.h})
\t\t(text ${q(c.text)})
\t\t(text_height ${c.th ?? 1})
\t\t(type ${c.type})${c.ecc ? `\n\t\t(ecc_level ${c.ecc})` : ''}
\t\t(hide ${c.hide ? 'yes' : 'no'})
\t\t(knockout ${c.ko ? 'yes' : 'no'})
\t)`,
  );
  fs.writeFileSync(outFile, `${head}\n${body.join('\n')}\n\t(embedded_fonts no)\n)\n`);
}

/** SVG 裡 evenodd 填色路徑的每一個環。 */
function rings(svgFile) {
  const svg = fs.readFileSync(svgFile, 'utf8');
  const out = [];
  for (const m of svg.matchAll(/<path style="fill:#[0-9A-F]+; fill-opacity:[\d.]+; stroke:none;fill-rule:evenodd;"\s*d="([^"]*)"/g))
    for (const r of m[1].split(/(?=M)/)) {
      const pts = [...r.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((p) => [+p[1], +p[2]]);
      if (pts.length > 2) out.push(pts);
    }
  return out;
}

function inside(rs, x, y) {
  let c = false;
  for (const r of rs)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  return c;
}

function sample(rs, x0, y0, w, h, nx, ny, ox = 0.5, oy = 0.5) {
  const g = [];
  for (let j = 0; j < ny; j++) {
    let row = '';
    for (let i = 0; i < nx; i++) row += inside(rs, x0 + ((i + ox) * w) / nx, y0 + ((j + oy) * h) / ny) ? '1' : '0';
    g.push(row);
  }
  return g;
}

function findGrid(rs, x0, y0, w, h, cands) {
  const same = (a, b) => a.every((r, j) => r === b[j]);
  for (const [nx, ny] of cands) {
    const c = sample(rs, x0, y0, w, h, nx, ny);
    if ([[0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]].every(([a, b]) => same(c, sample(rs, x0, y0, w, h, nx, ny, a, b)))) return c;
  }
  return null;
}

function linear(rs, c) {
  const xs = [...new Set(rs.flatMap((r) => r.map(([x]) => x.toFixed(4))))].map(Number).sort((a, b) => a - b);
  const d = xs.slice(1).map((v, k) => v - xs[k]).filter((v) => v > 0.001);
  const n = Math.round(c.w / Math.min(...d));
  let s = '';
  for (let k = 0; k < n; k++) s += inside(rs, c.x - c.w / 2 + ((k + 0.5) * c.w) / n, c.y) ? '1' : '0';
  return [s];
}

function extract(svgFile, casesFile, outFile) {
  const all = rings(svgFile);
  const cases = JSON.parse(fs.readFileSync(casesFile, 'utf8'));
  const square = [];
  for (let n = 5; n <= 180; n++) square.push([n, n]);
  const rect = [];
  for (let ny = 8; ny <= 150; ny += 2) for (let nx = 8; nx <= 150; nx += 2) rect.push([nx, ny]);
  rect.sort((a, b) => a[0] * a[1] - b[0] * b[1]);
  const symbols = [];
  for (const c of cases) {
    const rs = all.filter((r) => r.every(([x, y]) => Math.abs(x - c.x) <= c.w / 2 + 0.01 && Math.abs(y - c.y) <= c.h / 2 + 0.01));
    let rows = null;
    if (rs.length === 0) rows = null;
    else if (c.type === 'code128' || c.type === 'code39') rows = linear(rs, c);
    else rows = findGrid(rs, c.x - c.w / 2, c.y - c.h / 2, c.w, c.h, c.type === 'datamatrix' ? rect : square);
    if (!rows) {
      console.error('NONE', c.type, JSON.stringify(c.text));
      continue;
    }
    symbols.push({ kind: c.type, text: c.text, ...(c.ecc ? { ecc: c.ecc } : {}), rows });
    console.log(c.type, c.ecc ?? '', JSON.stringify(c.text), `${rows[0].length}x${rows.length}`);
  }
  fs.writeFileSync(outFile, JSON.stringify({ symbols }));
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'board' && args.length === 2) board(args[0], args[1]);
else if (cmd === 'extract' && args.length === 3) extract(args[0], args[1], args[2]);
else {
  console.error('usage: barcodelab.cjs board <cases.json> <out.kicad_pcb> | extract <out.svg> <cases.json> <out.json>');
  process.exit(2);
}
