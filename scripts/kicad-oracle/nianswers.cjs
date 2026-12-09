#!/usr/bin/env node
// Net Inspector 的標準答案（15-G3）：從 rec-pcb25 錄下的 AT-SPI 樹（KiCad 10.0.8 的 Net Inspector 表格）
// 取出欄位名稱與每一列的文字，寫成 pcb-core/fixtures/netinspector/kicad-tables.json.gz（net-inspector.oracle.test.ts 用）。
//
// 用法：node scripts/kicad-oracle/nianswers.cjs out.json.gz key=demos/dir/board.kicad_pcb:all.txt:def.txt … [csv:key=report.csv]
// · all.txt：Show Zero Pad Nets／Show Unconnected Nets 都打開時的表格（數值比對用）
// · def.txt：預設篩選（兩者都關）時的表格（只取網路名稱的順序：篩選與預設排序）
// · csv:key=file：Save Net Inspector Report... 存出的檔案原文
const fs = require('fs');
const zlib = require('zlib');

/** tree dump 中第一個看得見的 tree table → { cols, rows }。 */
function readTable(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const i0 = lines.findIndex((l) => /tree table/.test(l) && !/hidden\] @-2147483648,-2147483648 1x1/.test(l));
  const cols = [];
  const cells = [];
  for (let i = i0 + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!/^\s+table (column header|cell)/.test(l)) {
      if ((cells.length || cols.length) && !/^\s+table/.test(l)) break;
      continue;
    }
    // AT-SPI 的名稱以 Python repr 寫出：一般用單引號，內含單引號時用雙引號
    const m = l.match(/table (column header|cell)(?: '((?:[^'\\]|\\.)*)'| "((?:[^"\\]|\\.)*)")?/);
    const t = (m[2] ?? m[3] ?? '').replace(/\\(.)/g, (_, c) => c);
    if (m[1] === 'column header') cols.push(t);
    else cells.push(t);
  }
  const rows = [];
  for (let k = 0; k + cols.length <= cells.length; k += cols.length) rows.push(cells.slice(k, k + cols.length));
  return { cols, rows };
}

const [out, ...args] = process.argv.slice(2);
const res = { boards: {}, csv: {} };
for (const a of args) {
  if (a.startsWith('csv:')) {
    const [key, file] = a.slice(4).split('=');
    res.csv[key] = fs.readFileSync(file, 'utf8');
    continue;
  }
  const [key, spec] = a.split('=');
  const [board, all, def] = spec.split(':');
  const A = readTable(all);
  const D = readTable(def);
  res.boards[key] = { board, cols: A.cols, rows: A.rows, defNames: D.rows.map((r) => r[0]) };
}
fs.writeFileSync(out, zlib.gzipSync(JSON.stringify(res), { level: 9 }));
console.log(Object.entries(res.boards).map(([k, v]) => `${k} ${v.rows.length}/${v.defNames.length}`).join(', '));
