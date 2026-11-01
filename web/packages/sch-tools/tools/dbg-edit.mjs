import { loadProject } from './ercdiff-lib.mjs';
import { buildGraph } from '../index.ts';
const dir = '../../node_modules/.cache/eda-core-test/sch-edit-complex_hierarchy';
const { design } = loadProject(dir, 'complex_hierarchy.kicad_sch');
const g = buildGraph(design);
const bad = g.items.filter((i) => i.kind === 'pin' && (i.sub < 0 || !g.subs[i.sub]));
console.log('sheets', design.sheets.map((s) => s.namePath), 'bad pins', bad.length, bad.slice(0, 3).map((b) => [b.sheet.namePath, b.pin.ref, b.sub]));
import { runErc } from '../index.ts';
try { runErc(g, { context: { annotationChecks: false } }); console.log('erc ok'); } catch (e) { console.log(e.stack.split('\n').slice(0, 4).join('\n')); }
const refs = new Map();
for (const it of g.items.filter((i) => i.kind === 'pin')) { const k = it.pin.ref; refs.set(k, (refs.get(k) ?? 0) + 1); }
console.log([...refs].filter(([r]) => /^R[1-5]$/.test(r)));
