import fs from 'node:fs';
import { SchematicDoc, readPts } from '@webos/eda-core';
import { analyzeJunctions } from '../junction.ts';
import { symbolPinPositions } from '../graph.ts';
const f = process.argv[2];
const doc = SchematicDoc.parse(fs.readFileSync(f, 'utf8'));
const a = analyzeJunctions(doc);
const key = (p) => `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)}`;
const wires = doc.wires().map((n) => readPts(n.child('pts')));
const pins = [];
for (const s of doc.symbolNodes()) for (const p of symbolPinPositions(doc, s)) pins.push(p.at);
const cls = {};
for (const m of a.missing) {
  const ends = wires.filter((w) => key(w[0]) === key(m) || key(w[1]) === key(m)).length;
  const pn = pins.filter((p) => key(p) === key(m)).length;
  const mid = wires.filter((w) => key(w[0]) !== key(m) && key(w[1]) !== key(m) && Math.abs((w[1].x - w[0].x) * (m.y - w[0].y) - (w[1].y - w[0].y) * (m.x - w[0].x)) < 1e-6 && Math.min(w[0].x, w[1].x) - 1e-6 <= m.x && m.x <= Math.max(w[0].x, w[1].x) + 1e-6 && Math.min(w[0].y, w[1].y) - 1e-6 <= m.y && m.y <= Math.max(w[0].y, w[1].y) + 1e-6).length;
  const k = `ends=${ends} pins=${pn} mid=${mid}`;
  cls[k] = (cls[k] ?? 0) + 1;
}
console.log(cls);
