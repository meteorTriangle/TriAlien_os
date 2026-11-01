// 用法：node ... tools/dbg-net.mjs <專案目錄> <根檔名> <pin uuid 前綴>：列出該腳位所在 net 的所有腳位與標籤
import { loadProject } from './ercdiff-lib.mjs';
import { buildGraph } from '../index.ts';

const [dir, rootFile, prefix] = process.argv.slice(2);
const { design } = loadProject(dir, rootFile);
const g = buildGraph(design);
const it = g.items.find((i) => i.uuid?.startsWith(prefix));
if (!it) throw new Error('item not found');
const net = g.nets[g.subs[it.sub].net];
console.log('sub items', g.subs[it.sub].items.map((i) => i.kind + (i.text ? `:${i.text}` : '') + (i.pin ? `:${i.pin.ref}.${i.pin.number}/${i.pin.type}` : '')).join(' '));
console.log('net subs', net.subs.length, 'pins', net.pins.map((p) => `${p.pin.ref}.${p.pin.number}/${p.pin.type}${p.pin.hidden ? '(h)' : ''}`).join(' '));
console.log('drivers', net.drivers.map((d) => d.name).join(' '));
