#!/usr/bin/env node
// DRC 答案打包（15-F）：把 kicad-cli 10.0.8 `pcb drc --severity-all --format json` 的輸出壓成測試用的
// web/packages/pcb-core/fixtures/drc/kicad-drc.json.gz（每塊板只留 ignored_checks 與每筆違規的
// [type, severity, description, [[uuid, x, y, description], …]]，被排除的再加一個 1；gzip 後約 120 KB）。
//
// 用法：node drcoracle.cjs <out.json.gz> <key>=<board.kicad_pcb> …
//   旁邊要有 <board>.drc.json；同一個 key 會覆寫，其他 key 保留。
//   node drcoracle.cjs <out.json.gz> --rules <key>=<board.rpt> …：把 kicad-cli 預設格式報告（.rpt）裡每筆的規則行
//   （「Rule: netclass 'Default'」、「Local override」）加到已打包的違規後面（[…, 是否排除 0／1, 規則行]）；
//   以類型、描述、項目描述與位置配對，配不到的不加。key 的慣例：
//   lab/<名稱>＝fixtures/drc 裡的實驗板，demos/<目錄>/<板名>＝KiCad 範例（KICAD_CORPUS 下的相對路徑，不含副檔名）。
//
// 產生答案（一次一塊，不要同時跑錄影容器）：
//   scripts/kicad-cli-docker.sh pcb drc --severity-all --format json -o <board>.drc.json <board>.kicad_pcb
// 實驗板由 zonelab.cjs 從 fixtures/drc/<名稱>.spec.json 產生（需要填充的再跑 zonefill.py），見 DECISIONS D15-16～。
'use strict';
const fs = require('fs');
const zlib = require('zlib');

const [out, ...pairs] = process.argv.slice(2);
if (!out || !pairs.length) {
  console.error('usage: drcoracle.cjs <out.json.gz> <key>=<board.kicad_pcb> ...');
  process.exit(2);
}
const all = fs.existsSync(out) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(out)).toString('utf8')) : {};
const f4 = (n) => (Math.abs(n) < 5e-5 ? 0 : n).toFixed(4);
// .rpt 的一筆：[type]: 描述 / 規則行; 嚴重度 / @(x mm, y mm): 項目描述 …
function readRpt(file) {
  const out = [];
  let cur = null;
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
    const h = /^\[([a-z_]+)\]: (.*)$/.exec(l);
    if (h) { cur = { type: h[1], description: h[2], rule: null, items: [] }; out.push(cur); continue; }
    if (!cur) continue;
    if (cur.rule === null && l.startsWith('    ') && !l.startsWith('    @(')) { cur.rule = l.trim().replace(/; [a-z]+( \(excluded\))?$/, ''); continue; }
    const it = /^    @\(([-0-9.]+) mm, ([-0-9.]+) mm\): (.*)$/.exec(l);
    if (it) cur.items.push(`${it[1]},${it[2]} ${it[3]}`);
    else cur = null;
  }
  return out;
}
if (pairs[0] === '--rules') {
  for (const p of pairs.slice(1)) {
    const i = p.indexOf('=');
    const key = p.slice(0, i);
    const a = all[key];
    if (!a) { console.error(`${key}: not packed`); continue; }
    const pool = new Map();
    for (const e of readRpt(p.slice(i + 1))) {
      const k = `${e.type}|${e.description}|${e.items.join('|')}`;
      pool.set(k, [...(pool.get(k) ?? []), e.rule]);
    }
    let n = 0, miss = 0;
    for (const v of [...a.violations, ...a.unconnected]) {
      const k = `${v[0]}|${v[2]}|${v[3].map(([, x, y, d]) => `${f4(x)},${f4(y)} ${d}`).join('|')}`;
      const r = pool.get(k)?.shift();
      if (r == null) { miss++; continue; }
      v[4] = v[4] ? 1 : 0;
      v[5] = r;
      n++;
    }
    console.log(`${key}: ${n} rule lines${miss ? `, ${miss} not found in the report` : ''}`);
  }
  pairs.length = 0;
}
for (const p of pairs) {
  const i = p.indexOf('=');
  const key = p.slice(0, i);
  const board = p.slice(i + 1);
  const j = JSON.parse(fs.readFileSync(board.replace(/\.kicad_pcb$/, '.drc.json'), 'utf8'));
  const pack = (v) => [v.type, v.severity, v.description, v.items.map((it) => [it.uuid, it.pos.x, it.pos.y, it.description]), ...(v.excluded ? [1] : [])];
  all[key] = { ignored: j.ignored_checks.map((c) => c.key), violations: j.violations.map(pack), unconnected: j.unconnected_items.map(pack) };
  console.log(`${key}: ${j.violations.length} violations, ${j.unconnected_items.length} unconnected`);
}
const sorted = Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
fs.writeFileSync(out, zlib.gzipSync(JSON.stringify(sorted), { level: 9 }));
console.log(`${out}: ${Object.keys(sorted).length} boards`);
