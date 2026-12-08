#!/usr/bin/env node
// DRC 答案打包（15-F）：把 kicad-cli 10.0.8 `pcb drc --severity-all --format json` 的輸出壓成測試用的
// web/packages/pcb-core/fixtures/drc/kicad-drc.json.gz（每塊板只留 ignored_checks 與每筆違規的
// [type, severity, description, [[uuid, x, y, description], …]]，被排除的再加一個 1；gzip 後約 120 KB）。
//
// 用法：node drcoracle.cjs <out.json.gz> <key>=<board.kicad_pcb> …
//   旁邊要有 <board>.drc.json；同一個 key 會覆寫，其他 key 保留。key 的慣例：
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
