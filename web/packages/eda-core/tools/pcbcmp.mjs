import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { BoardDoc } from '../model/board.ts';
import { buildPcbConnectivity } from '../connectivity/pcb.ts';

const [, , src, work] = process.argv;
const name = path.basename(src);
const wd = path.join(work, 'pcb_' + name.replace(/[^\w.-]/g, '_'));
fs.rmSync(wd, { recursive: true, force: true });
fs.mkdirSync(wd, { recursive: true });
fs.copyFileSync(src, path.join(wd, 'b.kicad_pcb'));
let t0 = performance.now();
const doc = BoardDoc.parse(fs.readFileSync(src, 'utf8'));
const shape = doc.shape();
const t1 = performance.now();
const res = buildPcbConnectivity(shape);
const t2 = performance.now();
let drc;
try {
  execFileSync('/home/triangle/TriAlien_os/scripts/kicad-cli-docker.sh', ['pcb', 'drc', '--format', 'json', '--severity-all', '-o', 'drc.json', 'b.kicad_pcb'], { cwd: wd, stdio: 'pipe', timeout: 600000 });
  drc = JSON.parse(fs.readFileSync(path.join(wd, 'drc.json'), 'utf8'));
} catch (e) { console.log('drc failed', String(e).slice(0, 200)); }
const un = drc?.unconnected_items ?? [];
// 以「兩端 net」比對：KiCad 每個項目的描述含 net；改以每個 net 的未連接數量比較
const kicadByNet = new Map();
for (const u of un) { const m = /\[([^\]]*)\]/.exec(u.items?.[0]?.description ?? ''); const k = m ? m[1] : '?'; kicadByNet.set(k, (kicadByNet.get(k) ?? 0) + 1); }
const mineByNet = new Map();
for (const e of res.unconnected) mineByNet.set(e.net, (mineByNet.get(e.net) ?? 0) + 1);
let same = 0, diff = [];
for (const k of new Set([...kicadByNet.keys(), ...mineByNet.keys()])) { if ((kicadByNet.get(k) ?? 0) === (mineByNet.get(k) ?? 0)) same++; else diff.push([k, kicadByNet.get(k) ?? 0, mineByNet.get(k) ?? 0]); }
console.log(`${name}: nets=${res.stats.nets} islands=${res.stats.islands} mineUnconnected=${res.stats.unconnected} kicadUnconnected=${un.length} perNetSame=${same} perNetDiff=${diff.length} parse+extract=${(t1 - t0).toFixed(0)}ms connectivity=${(t2 - t1).toFixed(0)}ms`);
for (const d of diff.slice(0, 5)) console.log('   ', d.join(' '));
if (un[0]) console.log('   sample', JSON.stringify(un[0]).slice(0, 300));
