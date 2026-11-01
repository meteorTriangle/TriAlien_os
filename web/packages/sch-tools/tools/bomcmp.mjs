import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { loadProject } from './ercdiff-lib.mjs';
import { buildBom, bomToCsv } from '../index.ts';
const cli = path.resolve('../../../scripts/kicad-cli-docker.sh');
const W = path.resolve('../../node_modules/.cache/sch-work');
const [proj, root, ...extra] = process.argv.slice(2);
const dir = path.join(W, proj);
const { design } = loadProject(dir, root + '.kicad_sch');
const variants = [
  { name: 'default', cli: [], opts: {} },
  { name: 'group', cli: ['--group-by', 'Value,Footprint'], opts: { groupBy: ['Value', 'Footprint'] } },
  { name: 'group-noranges', cli: ['--group-by', 'Value,Footprint', '--ref-range-delimiter', ''], opts: { groupBy: ['Value', 'Footprint'], refRangeDelimiter: '' } },
  { name: 'fields', cli: ['--group-by', 'Value', '--fields', 'Reference,Value,Datasheet,QUANTITY,ITEM_NUMBER', '--labels', 'Ref,Val,DS,Qty,#', '--exclude-dnp'], opts: { groupBy: ['Value'], fields: ['Reference', 'Value', 'Datasheet', 'QUANTITY', 'ITEM_NUMBER'], labels: ['Ref', 'Val', 'DS', 'Qty', '#'], excludeDnp: true } },
];
for (const v of variants) {
  execFileSync(cli, ['sch', 'export', 'bom', ...v.cli, '-o', 'bom-' + v.name + '.csv', root + '.kicad_sch'], { cwd: dir, stdio: 'pipe' });
  const k = fs.readFileSync(path.join(dir, 'bom-' + v.name + '.csv'), 'utf8');
  const o = bomToCsv(buildBom(design, v.opts));
  const kl = k.trim().split('\n'), ol = o.trim().split('\n');
  const same = k.trim() === o.trim();
  console.log(proj, v.name, same ? 'IDENTICAL' : `DIFF kicad=${kl.length} ours=${ol.length}`);
  if (!same) { const n = Math.min(kl.length, ol.length); let shown = 0; for (let i = 0; i < n && shown < 4; i++) if (kl[i] !== ol[i]) { console.log('  K', kl[i].slice(0, 160)); console.log('  O', ol[i].slice(0, 160)); shown++; } }
}
