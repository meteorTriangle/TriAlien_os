// 對語料所有 .kicad_sch：我們算出的必要 junction 與檔案內既有的 junction 比對
import fs from 'node:fs';
import path from 'node:path';
import { SchematicDoc } from '@webos/eda-core';
import { analyzeJunctions } from '../junction.ts';

const root = process.argv[2];
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.kicad_sch')) files.push(p); } })(root);
let exist = 0, req = 0, both = 0, missing = 0, redundant = 0, n = 0;
const worst = [];
for (const f of files) {
  let doc;
  try { doc = SchematicDoc.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
  const a = analyzeJunctions(doc);
  const e = a.existing.length, r = a.required.length, m = a.missing.length, x = a.redundant.length;
  exist += e; req += r; missing += m; redundant += x; both += e - x; n++;
  worst.push([m + x, path.relative(root, f), { existing: e, required: r, missing: m, redundant: x }]);
}
console.log(`files=${n} existing=${exist} required=${req} matched=${both} missing(required, not in file)=${missing} redundant(in file, not required)=${redundant}`);
console.log(`recall of file junctions = ${(100 * both / exist).toFixed(2)}%  precision of required = ${(100 * (req - missing) / req).toFixed(2)}%`);
worst.sort((a, b) => b[0] - a[0]);
for (const w of worst.slice(0, 8)) console.log(w[1], JSON.stringify(w[2]));
