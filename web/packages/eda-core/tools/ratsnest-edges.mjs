// 逐條比對飛線（以兩端項目的 uuid）：node --experimental-transform-types --import ./register.mjs ratsnest-edges.mjs <.kicad_pcb> <drc.json>
// kicad-cli 的每條 unconnected_item 有兩個項目 uuid；我們的每條飛線兩端也有，順序不拘。
import fs from 'node:fs';
import { BoardDoc } from '../model/board.ts';
import { buildPcbConnectivity } from '../connectivity/pcb.ts';

const [, , pcb, drcFile] = process.argv;
const drc = JSON.parse(fs.readFileSync(drcFile, 'utf8'));
const mine = buildPcbConnectivity(BoardDoc.parse(fs.readFileSync(pcb, 'utf8')).shape()).unconnected;
// 以項目 uuid 比對（不受 kicad-cli 對走線／銅區回報「代表座標」的影響）；順序不拘。
const key = (a, b) => [a, b].sort().join('|');
const mineKeys = new Map();
for (const e of mine) { const k = key(e.from.uuid ?? e.from.id, e.to.uuid ?? e.to.id); mineKeys.set(k, (mineKeys.get(k) ?? 0) + 1); }
let exact = 0, zoneInvolved = 0, zoneMatched = 0;
const misses = [];
for (const u of drc.unconnected_items) {
  const isZone = u.items.some((i) => /^Zone/.test(i.description));
  if (isZone) zoneInvolved++;
  const k = key(u.items[0].uuid, u.items[1].uuid);
  const left = mineKeys.get(k) ?? 0;
  if (left > 0) { mineKeys.set(k, left - 1); exact++; if (isZone) zoneMatched++; } else misses.push(u);
}
console.log(`edges kicad=${drc.unconnected_items.length} mine=${mine.length} sameItemPair=${exact} (${((100 * exact) / drc.unconnected_items.length).toFixed(1)}%) zoneEdges=${zoneInvolved} zoneMatched=${zoneMatched}`);
for (const m of misses.slice(0, +process.env.SHOW || 4)) console.log('  miss', m.items.map((i) => `${i.description.slice(0, 48)} @(${i.pos.x},${i.pos.y})`).join('  <->  '));
