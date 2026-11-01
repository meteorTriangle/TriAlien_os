import { loadProject } from './ercdiff-lib.mjs';
import { buildGraph, runErc } from '../index.ts';
const [dir, rootFile, prefix] = process.argv.slice(2);
const { design } = loadProject(dir, rootFile);
const g = buildGraph(design);
const r = runErc(g);
for (const v of r.violations) if (v.items.some((i) => i.uuid.startsWith(prefix))) console.log(v.type, JSON.stringify(v.items.map((i) => [i.description, i.pos])));
const it = g.items.find((i) => i.uuid?.startsWith(prefix));
console.log(it.kind, it.at, it.end, it.sheet.namePath);
