// 用法：node --import ./tools/register.mjs tools/ercdiff.mjs <專案目錄> <根檔名> [oracle.json] [-v]
// 載入專案、執行我們的 ERC，與 kicad-cli 的 JSON（預設 <專案目錄>/erc-oracle.json）比對並列出差異。
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from './ercdiff-lib.mjs';
import { buildGraph, runErc, ercSettingsFromProject, ercToKicadJson, compareErc } from '../index.ts';

const args = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const verbose = process.argv.includes('-v');
const [dir, rootFile, oraclePath = path.join(args[0], 'erc-oracle.json')] = args;

const { design, project, context } = loadProject(dir, rootFile);
const t0 = Date.now();
const graph = buildGraph(design);
const report = runErc(graph, { settings: ercSettingsFromProject(project), context });
const ms = Date.now() - t0;
const mine = ercToKicadJson(report);
const oracle = JSON.parse(fs.readFileSync(oraclePath, 'utf8'));
const byUuid = new Map(graph.items.filter((i) => i.uuid).map((i) => [i.uuid, i]));
const netOfUuid = (u) => { const it = byUuid.get(u); return it && it.sub >= 0 ? String(graph.subs[it.sub].net) : undefined; };
const d = compareErc(oracle, mine, process.env.STRICT ? {} : { netOfUuid });
console.log(`${path.basename(dir)}: ${ms} ms, sheets=${design.sheets.length}`);
for (const s of d.perType) console.log(`  ${s.type.padEnd(28)} oracle=${String(s.oracle).padStart(4)} ours=${String(s.ours).padStart(4)} matched=${String(s.matched).padStart(4)}${s.oracle === s.ours && s.ours === s.matched ? '' : '   <<<'}`);
console.log(`  fieldMismatch=${d.fieldMismatch.length}`);
const show = Number(process.env.SHOW ?? (verbose ? 8 : 0));
const skip = process.env.SKIP ? new RegExp(process.env.SKIP) : null;
if (skip) { d.onlyOracle = d.onlyOracle.filter((x) => !skip.test(x.v.type)); d.onlyOurs = d.onlyOurs.filter((x) => !skip.test(x.v.type)); d.fieldMismatch = d.fieldMismatch.filter((x) => !skip.test(x.key)); }
for (const x of d.onlyOracle.slice(0, show)) console.log('  ONLY-ORACLE', x.sheet, JSON.stringify(x.v));
for (const x of d.onlyOurs.slice(0, show)) console.log('  ONLY-OURS  ', x.sheet, JSON.stringify(x.v));
for (const x of d.fieldMismatch.slice(0, show)) console.log('  FIELD', x.key.slice(0, 80), x.what);
