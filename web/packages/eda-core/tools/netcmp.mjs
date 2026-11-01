import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SchematicDoc } from '../model/schematic.ts';
import { buildSchConnectivity } from '../connectivity/schematic.ts';
import { Netlist } from '../formats/netlist.ts';

const [, , src, work] = process.argv; // src: root .kicad_sch ; work: scratch dir
const dir = path.dirname(src);
const name = path.basename(src);
const wd = path.join(work, path.basename(dir).replace(/\s/g, '_'));
fs.rmSync(wd, { recursive: true, force: true });
fs.mkdirSync(wd, { recursive: true });
fs.cpSync(dir, wd, { recursive: true, filter: (s) => !s.endsWith('.kicad_pcb') && !s.endsWith('.pretty') });
execFileSync('/home/triangle/TriAlien_os/scripts/kicad-cli-docker.sh', ['sch', 'export', 'netlist', '--format', 'kicadsexpr', '-o', 'oracle.net', name], { cwd: wd, stdio: 'pipe' });
const oracle = Netlist.parse(fs.readFileSync(path.join(wd, 'oracle.net'), 'utf8'));
const doc = SchematicDoc.parse(fs.readFileSync(src, 'utf8'));
const res = buildSchConnectivity(doc, { loadSheet: (f) => { const p = path.join(dir, f); return fs.existsSync(p) ? SchematicDoc.parse(fs.readFileSync(p, 'utf8')) : undefined; } });
const omap = oracle.pinMap(); // name -> pins
const mine = new Map(res.nets.map((n) => [n.name, n.pins.map((p) => `${p.ref}.${p.number}`).sort()]));
// 以腳位集合比較
const sig = (a) => a.join(',');
const oset = new Map([...omap].map(([k, v]) => [sig(v), k]));
const mset = new Map([...mine].map(([k, v]) => [sig(v), k]));
let same = 0, nameDiff = 0, onlyO = [], onlyM = [];
for (const [s, n] of oset) { if (mset.has(s)) { if (mset.get(s) === n) same++; else { nameDiff++; if (process.env.V) console.log('NAME', n, '<>', mset.get(s)); } } else onlyO.push([n, s]); }
for (const [s, n] of mset) if (!oset.has(s)) onlyM.push([n, s]);
console.log(`${name}: oracle nets=${omap.size} mine=${mine.size} samePinsAndName=${same} samePinsDiffName=${nameDiff} onlyOracle=${onlyO.length} onlyMine=${onlyM.length} warnings=${res.warnings.length}`);
const show = +process.env.SHOW || 3;
for (const [n, s] of onlyO.slice(0, show)) console.log('  O', n, s.slice(0, 150));
for (const [n, s] of onlyM.slice(0, show)) console.log('  M', n, s.slice(0, 150));
if (res.warnings.length) console.log('  W', res.warnings.slice(0, 3));
