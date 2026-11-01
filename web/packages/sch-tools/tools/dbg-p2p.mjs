// 分析 kicad-cli 的 pin_to_pin 是怎麼從 net 內的腳位挑出來的
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from './ercdiff-lib.mjs';
import { buildGraph } from '../index.ts';

const [dir, rootFile] = process.argv.slice(2);
const { design } = loadProject(dir, rootFile);
const g = buildGraph(design);
const oracle = JSON.parse(fs.readFileSync(path.join(dir, 'erc-oracle.json'), 'utf8'));
const pairs = oracle.sheets.flatMap((s) => s.violations).filter((v) => v.type === 'pin_to_pin');
const byUuid = new Map(g.items.filter((i) => i.pin).map((i) => [i.uuid, i]));
const perNet = new Map();
for (const v of pairs) {
  const a = byUuid.get(v.items[0].uuid);
  const b = byUuid.get(v.items[1].uuid);
  const net = g.subs[a.sub].net;
  if (!perNet.has(net)) perNet.set(net, []);
  perNet.get(net).push([a, b]);
}
let shown = 0;
for (const [n, ps] of [...perNet].sort((x, y) => y[1].length - x[1].length)) {
  const net = g.nets[n];
  if (shown++ >= Number(process.env.SHOW ?? 4)) break;
  const idx = new Map(net.pins.map((p, i) => [p, i]));
  console.log(`net ${net.drivers[0]?.name ?? '(auto)'} pins=${net.pins.length} reported=${ps.length}`);
  console.log('  types:', net.pins.map((p, i) => `${i}:${p.pin.ref}.${p.pin.number}/${p.pin.type[0]}${p.pin.type.slice(-1)}`).join(' '));
  console.log('  pairs:', ps.map(([a, b]) => `${idx.get(a)}-${idx.get(b)}`).join(' '));
}
console.log('---- degree analysis');
for (const [n, ps] of [...perNet].sort((x, y) => y[1].length - x[1].length).slice(0, 8)) {
  const net = g.nets[n];
  const deg = new Map();
  for (const [a, b] of ps) for (const p of [a, b]) deg.set(p, (deg.get(p) ?? 0) + 1);
  const cnt = {};
  for (const p of net.pins) cnt[p.pin.type] = (cnt[p.pin.type] ?? 0) + 1;
  const degs = {};
  for (const [p, d] of deg) { const k = p.pin.type + ':' + d; degs[k] = (degs[k] ?? 0) + 1; }
  const first = (t) => net.pins.filter((p) => p.pin.type === t).length;
  console.log(net.drivers[0]?.name, 'pins', JSON.stringify(cnt), 'pairs', ps.length, 'degrees', JSON.stringify(degs), 'unseen', net.pins.filter((p) => !deg.has(p)).map((p) => p.pin.type[0] + p.pin.type.slice(-1)).join('').length / 2);
}
console.log('---- small nets');
let k = 0;
for (const [n, ps] of [...perNet].sort((x, y) => g.nets[x[0]].pins.length - g.nets[y[0]].pins.length)) {
  const net = g.nets[n];
  if (net.pins.length < 3 || k++ > 14) continue;
  const idx = new Map(net.pins.map((p, i) => [p, i]));
  console.log(net.pins.map((p, i) => `${i}:${p.pin.ref}.${p.pin.number}/${p.pin.type}@${p.at.x},${p.at.y}`).join(' | '), '=> pairs', ps.map(([a, b]) => `${idx.get(a)}-${idx.get(b)}`).join(' '));
}
console.log('---- same-sub test');
let same = 0, diff = 0;
const perSub = new Map();
for (const v of pairs) {
  const a = byUuid.get(v.items[0].uuid), b = byUuid.get(v.items[1].uuid);
  if (a.sub === b.sub) { same++; if (!perSub.has(a.sub)) perSub.set(a.sub, []); perSub.get(a.sub).push([a, b, v.description]); } else diff++;
}
console.log({ same, diff });
let kk = 0;
for (const [s, ps] of perSub) {
  const sub = g.subs[s];
  const pins = sub.items.filter((i) => i.kind === 'pin');
  if (pins.length < 3 || kk++ > 12) continue;
  const idx = new Map(pins.map((p, i) => [p, i]));
  console.log(pins.map((p, i) => `${i}:${p.pin.ref}.${p.pin.number}/${p.pin.type}@${p.at.x},${p.at.y}`).join(' | '), '=> pairs', ps.map(([a, b]) => `${idx.get(a)}-${idx.get(b)}`).join(' '));
}
