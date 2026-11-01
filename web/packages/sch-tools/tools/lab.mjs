// ERC 實驗室：用小型合成原理圖測 kicad-cli 的實際行為，並與我們的 ERC 並排顯示。
// 用法：node --experimental-transform-types --no-warnings --import ./tools/register.mjs tools/lab.mjs [情境名稱前綴…]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SchematicDoc, ProjectDoc, newUuid } from '@webos/eda-core';
import { loadDesign, buildGraph, runErc, ercSettingsFromProject, ercToKicadJson, DEFAULT_SEVERITIES } from '../index.ts';
import { scenarios } from './lab-scenarios.mjs';

const root = path.resolve(new URL('../../../node_modules/.cache/sch-work/lab', import.meta.url).pathname);
fs.mkdirSync(root, { recursive: true });
const want = process.argv.slice(2);
const cli = path.resolve(new URL('../../../../scripts/kicad-cli-docker.sh', import.meta.url).pathname);
const IGNORE = new Set(['lib_symbol_issues', 'footprint_link_issues']);

function project() {
  const p = ProjectDoc.create('lab.kicad_pro');
  for (const k of Object.keys(DEFAULT_SEVERITIES)) p.set(['erc', 'rule_severities', k], 'error');
  return p;
}

const sev = (j) => j.sheets.flatMap((s) => s.violations.map((v) => `${v.type}${v.severity === 'warning' ? '(w)' : ''} [${s.path}] "${v.description}" ${v.items.map((i) => `${i.description}@${i.pos.x},${i.pos.y}`).join(' | ')}`)).sort();

for (const [name, build] of Object.entries(scenarios)) {
  if (want.length && !want.some((w) => name.startsWith(w))) continue;
  const dir = path.join(root, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const sch = SchematicDoc.create({ uuid: newUuid() });
  const extra = {};
  build(sch, extra);
  const pro = project();
  fs.writeFileSync(path.join(dir, 's.kicad_sch'), sch.serialize());
  fs.writeFileSync(path.join(dir, 's.kicad_pro'), pro.serialize());
  for (const [f, d] of Object.entries(extra.sheets ?? {})) fs.writeFileSync(path.join(dir, f), d.serialize());
  let oracle;
  try {
    execFileSync(cli, ['sch', 'erc', '--severity-all', '--format', 'json', '-o', 'o.json', 's.kicad_sch'], { cwd: dir, stdio: 'pipe' });
    oracle = JSON.parse(fs.readFileSync(path.join(dir, 'o.json'), 'utf8'));
  } catch (e) {
    console.log(`## ${name}: kicad-cli failed: ${String(e.stderr ?? e).slice(0, 300)}`);
    continue;
  }
  const load = (f) => (f === 's.kicad_sch' ? sch : extra.sheets?.[f]);
  const design = loadDesign(sch, load, { rootFile: 's.kicad_sch', project: pro });
  const mine = ercToKicadJson(runErc(buildGraph(design), { settings: ercSettingsFromProject(pro), context: { annotationChecks: false, textVariables: new Map() } }));
  const o = sev(oracle).filter((l) => !IGNORE.has(l.split(' ')[0].replace('(w)', '')));
  const m = sev(mine).filter((l) => !IGNORE.has(l.split(' ')[0].replace('(w)', '')));
  const same = JSON.stringify(o) === JSON.stringify(m);
  console.log(`## ${name} ${same ? 'SAME' : 'DIFF'}`);
  if (!same || process.env.ALL) {
    for (const l of o) console.log('  K ' + l);
    for (const l of m) console.log('  O ' + l);
  }
}
