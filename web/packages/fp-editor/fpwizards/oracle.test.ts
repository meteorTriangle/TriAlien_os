// 精靈與 KiCad 10.0.8 的輸出比對（14-E）。完整的 497 組參數在 WIZ_ORACLE 指的資料夾（每個精靈一個 JSON，
// 由 scripts/kicad10-ui/dialogs/fpwizard-oracle.py 產生，約 10 MB 不納入版本庫）；沒有時只比對版本庫裡的預設值輸出
// （fixtures/fpwizards-defaults.json）。WIZ_ONLY=<精靈名稱> 只跑一個。
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { serialize } from '@webos/eda-core';
import { compareFootprint } from './compare';
import { Params, runWizard } from './framework';
import { WIZARDS, prepareWizards } from './index';

interface Run {
  set: Record<string, string>;
  footprint: string;
  messages: string;
}
interface OracleWizard {
  name: string;
  params: { page: string; names: string[]; types: string[]; values: string[]; designators: string[]; hints: string[] }[];
  runs: Run[];
}

const dir = process.env.WIZ_ORACLE;
const only = process.env.WIZ_ONLY;
const fixture = new URL('../fixtures/fpwizards-defaults.json', import.meta.url);

function load(): OracleWizard[] {
  if (dir && existsSync(dir)) return readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as OracleWizard);
  return JSON.parse(readFileSync(fixture, 'utf8')) as OracleWizard[];
}

const oracle = load().filter((w) => !only || w.name === only);

// 自訂焊盤只比外形的精靈與容差（mm），見 compare.ts 與 scrollwheel.ts 開頭。
const CUSTOM_PAD_TOL: Record<string, number> = { ScrollWheel: 0.0005 };
// 已知的例外（參數組 → 容差）：ScrollWheel bands = 8 時梳齒重疊、外框自我相交，KiCad 的多邊形運算在細頸處
// 與 Clipper2 的結果差 0.066 mm（D14-13）。
const PAD_TOL_EXCEPTIONS: { wizard: string; set: Record<string, string>; tol: number }[] = [{ wizard: 'ScrollWheel', set: { 'Pads|bands': '8' }, tol: 0.07 }];

function padTol(wizard: string, set: Record<string, string>): number | undefined {
  const ex = PAD_TOL_EXCEPTIONS.find((e) => e.wizard === wizard && JSON.stringify(e.set) === JSON.stringify(set));
  return ex ? ex.tol : CUSTOM_PAD_TOL[wizard];
}

beforeAll(() => prepareWizards());

describe('封裝精靈 vs KiCad 10.0.8', () => {
  it('精靈清單與參數定義相同', () => {
    for (const o of oracle) {
      const w = WIZARDS.find((x) => x.name === o.name);
      expect(w, o.name).toBeDefined();
      const defs = o.params.flatMap((pg) =>
        pg.names.map((n, i) => ({ page: pg.page, name: n, type: pg.types[i], value: pg.values[i], designator: pg.designators[i]!.trim(), hint: pg.hints[i] })),
      );
      expect(
        w!.params.map((d) => ({ page: d.page, name: d.name, type: d.type, value: d.value, designator: d.designator ?? '', hint: d.hint ?? '' })),
        o.name,
      ).toEqual(defs);
    }
  });

  for (const o of oracle) {
    it(o.name, () => {
      const w = WIZARDS.find((x) => x.name === o.name);
      if (!w) throw new Error(`沒有精靈 ${o.name}`);
      const bad: string[] = [];
      o.runs.forEach((r, i) => {
        const p = new Params(w.params);
        for (const [k, v] of Object.entries(r.set)) {
          const [page, name] = k.split('|') as [string, string];
          p.set(page, name, v);
        }
        const res = runWizard(w, p, () => '00000000-0000-0000-0000-000000000000');
        const errs: string[] = [];
        if (res.messages !== r.messages) errs.push(`訊息不同：\n${JSON.stringify(res.messages)}\n≠ ${JSON.stringify(r.messages)}`);
        errs.push(...compareFootprint(res.footprint, r.footprint, 6, { customPadTol: padTol(o.name, r.set) }));
        if (errs.length) bad.push(`#${i} ${JSON.stringify(r.set)}\n  ${errs.join('\n  ')}`);
      });
      if (bad.length) {
        const n = Number(process.env.WIZ_SHOW ?? 4);
        throw new Error(`${bad.length}/${o.runs.length} 組不同：\n${bad.slice(0, n).join('\n')}`);
      }
      expect(serialize(runWizard(w, new Params(w.params)).footprint)).toContain('(footprint');
    }, 120_000); // ScrollWheel 的外形比對是逐點對逐邊，30 組約 7 秒
  }
});
