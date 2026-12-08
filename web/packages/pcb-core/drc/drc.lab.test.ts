// 開發用：對 kicad-cli `pcb drc --severity-all --format json` 的輸出逐筆比對。
// WEBOS_DRC_BOARDS＝以冒號分隔的 .kicad_pcb 路徑（旁邊要有同名的 .drc.json）。結果寫到 <板名>.compare.txt。
// WEBOS_DRC_TYPES＝只比這些類型；WEBOS_DRC_SHOW＝列出幾筆差異（預設 40）；WEBOS_DRC_DUMP＝另寫 <板名>.ours.json
// 與 <板名>.markers.txt（每筆違規的排除鍵，對 KiCad 存出的 drc_exclusions 用）。
import { describe, it } from 'vitest';
import { fs, path } from '@webos/eda-core/testing/env';
import { parse } from '@webos/eda-core';
import { compareDrc, drcToKicadJson, runDrc, type KicadDrcJson } from './index';
import { exclusionKey } from './exclusions';

const boards = (process.env.WEBOS_DRC_BOARDS ?? '').split(':').filter(Boolean);
const showN = Number(process.env.WEBOS_DRC_SHOW ?? 40);
const only = process.env.WEBOS_DRC_TYPES ? new Set(process.env.WEBOS_DRC_TYPES.split(',')) : undefined;

describe.skipIf(!boards.length)('DRC vs kicad-cli', () => {
  for (const file of boards) {
    it(path.basename(file), async () => {
      const root = parse(fs.readFileSync(file, 'utf8'));
      const pro = file.replace(/\.kicad_pcb$/, '.kicad_pro');
      const dru = file.replace(/\.kicad_pcb$/, '.kicad_dru');
      const project = fs.existsSync(pro) ? JSON.parse(fs.readFileSync(pro, 'utf8')) : undefined;
      const t0 = Date.now();
      const r = await runDrc(root, { project, dru: fs.existsSync(dru) ? fs.readFileSync(dru, 'utf8') : undefined, source: path.basename(file) });
      const ms = Date.now() - t0;
      const mine = drcToKicadJson(r);
      if (process.env.WEBOS_DRC_DUMP) {
        fs.writeFileSync(file.replace(/\.kicad_pcb$/, '.ours.json'), JSON.stringify(mine, null, 1));
        fs.writeFileSync(file.replace(/\.kicad_pcb$/, '.markers.txt'), [...r.violations, ...r.unconnected].map((v) => `${v.severity} ${exclusionKey(v)}  ${v.description}`).join('\n') + '\n');
      }
      const oracle = JSON.parse(fs.readFileSync(file.replace(/\.kicad_pcb$/, '.drc.json'), 'utf8')) as KicadDrcJson;
      const keep = (j: KicadDrcJson): KicadDrcJson => (only ? { ...j, violations: j.violations.filter((v) => only.has(v.type)), unconnected_items: j.unconnected_items.filter((v) => only.has(v.type)) } : j);
      const d = compareDrc(keep(oracle), keep(mine));
      const lines: string[] = [`${path.basename(file)}  ${ms} ms`];
      const ign = (j: KicadDrcJson): string => j.ignored_checks.map((c) => c.key).join(',');
      if (ign(oracle) !== ign(mine)) lines.push(`ignored differ:\n  kicad ${ign(oracle)}\n  ours  ${ign(mine)}`);
      for (const s of d.perType) lines.push(`${s.oracle === s.matched && s.ours === s.matched ? 'OK  ' : 'DIFF'} ${s.type.padEnd(36)} kicad ${String(s.oracle).padStart(4)}  ours ${String(s.ours).padStart(4)}  matched ${String(s.matched).padStart(4)}`);
      const fm = new Map<string, number>();
      for (const f of d.fieldMismatch) fm.set(`${f.type}: ${f.what}`, (fm.get(`${f.type}: ${f.what}`) ?? 0) + 1);
      if (fm.size) lines.push('field mismatches:', ...[...fm].slice(0, 60).map(([k, n]) => `  ${n}× ${k}`));
      const show = (v: KicadDrcJson['violations'][number]): string => `  ${v.type}: ${v.description}\n${v.items.map((i) => `      ${i.description} @ ${i.pos.x},${i.pos.y} ${i.uuid}`).join('\n')}`;
      if (d.onlyOracle.length) lines.push(`only kicad (${d.onlyOracle.length}):`, ...d.onlyOracle.slice(0, showN).map(show));
      if (d.onlyOurs.length) lines.push(`only ours (${d.onlyOurs.length}):`, ...d.onlyOurs.slice(0, showN).map(show));
      fs.writeFileSync(file.replace(/\.kicad_pcb$/, '.compare.txt'), `${lines.join('\n')}\n`);
    }, 600_000);
  }
});
