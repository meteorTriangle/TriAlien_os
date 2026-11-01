// 用法：node --experimental-transform-types --no-warnings --import ./tools/register.mjs tools/erctable.mjs
// 讀取快取的 kicad-cli ERC JSON，輸出「類型 × 專案」的「我們/kicad-cli」數量表（Markdown）。
import fs from 'node:fs';
import path from 'node:path';
import { loadProject } from './ercdiff-lib.mjs';
import { buildGraph, runErc, ercSettingsFromProject, ercToKicadJson, compareErc } from '../index.ts';

const W = '../../node_modules/.cache/sch-work';
const projects = ['complex_hierarchy', 'ecc83-pp', 'interf_u', 'kit-dev-coldfire-xilinx_5213', 'multichannel_mixer', 'One-Air-Max', 'pic_programmer', 'StickHub', 'tinytapeout-demo', 'video', 'CM5_MINIMA_3', 'mainsheet'];

for (const prefix of ['', 'all-']) {
  const cols = [];
  for (const p of projects) {
    const dir = path.join(W, prefix + p);
    const { design, project, context } = loadProject(dir, p + '.kicad_sch');
    const graph = buildGraph(design);
    const mine = ercToKicadJson(runErc(graph, { settings: ercSettingsFromProject(project), context }));
    const oracle = JSON.parse(fs.readFileSync(path.join(dir, 'erc-oracle.json'), 'utf8'));
    const byUuid = new Map(graph.items.filter((i) => i.uuid).map((i) => [i.uuid, i]));
    const netOfUuid = (u) => { const it = byUuid.get(u); return it && it.sub >= 0 ? String(graph.subs[it.sub].net) : undefined; };
    const d = compareErc(oracle, mine, { netOfUuid });
    cols.push({ p, per: new Map(d.perType.map((s) => [s.type, s])), fm: d.fieldMismatch.length });
  }
  const types = [...new Set(cols.flatMap((c) => [...c.per.keys()]))].sort();
  console.log(`\n### 變體：${prefix ? '全部規則設為 warning（all-）' : '專案自帶嚴重度'}\n`);
  console.log(`| 類型 | ${cols.map((c) => c.p).join(' | ')} |`);
  console.log(`|---|${cols.map(() => '---').join('|')}|`);
  for (const t of types) {
    const cells = cols.map((c) => {
      const s = c.per.get(t);
      if (!s) return '·';
      const ok = s.oracle === s.ours && s.ours === s.matched;
      return `${s.ours}/${s.oracle}${ok ? '' : ` (配對 ${s.matched}) ⚠`}`;
    });
    console.log(`| ${t} | ${cells.join(' | ')} |`);
  }
  console.log(`| 欄位不符 | ${cols.map((c) => c.fm).join(' | ')} |`);
}
