// 分析 power_pin_not_driven / pin_not_driven 選到哪一個腳位
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from './ercdiff-lib.mjs';
import { buildGraph } from '../index.ts';

const [dir, rootFile] = process.argv.slice(2);
const { design } = loadProject(dir, rootFile);
const g = buildGraph(design);
const oracle = JSON.parse(fs.readFileSync(path.join(dir, 'erc-oracle.json'), 'utf8'));
const byUuid = new Map(g.items.filter((i) => i.pin).map((i) => [i.uuid, i]));
for (const v of oracle.sheets.flatMap((s) => s.violations)) {
  if (v.type !== 'power_pin_not_driven' && v.type !== 'pin_not_driven') continue;
  const it = byUuid.get(v.items[0].uuid);
  const net = g.nets[g.subs[it.sub].net];
  const t = v.type === 'power_pin_not_driven' ? 'power_in' : 'input';
  const cands = net.pins.filter((p) => p.pin.type === t);
  if (cands.length < 2) continue;
  const idx = cands.indexOf(it);
  const us = cands.map((p) => p.uuid).sort(); const rank = us.indexOf(it.uuid); const rs = cands.map((p) => p.pin.ref).sort(); console.log(v.type, 'cands', cands.length, 'uuidRank', rank, 'refRank', rs.indexOf(it.pin.ref), 'first/last in file', idx);
}
