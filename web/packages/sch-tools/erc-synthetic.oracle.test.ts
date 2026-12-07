// 合成的小型原理圖（`fixtures/erc/*.kicad_sch`，專門觸發單一規則）與 kicad-cli 的 ERC 比對（D12A-84）。
// 官方示範專案沒有出現這些規則：缺少的 input／雙向／電源輸入單元、堆疊腳號格式錯誤、接地腳沒接地、未定義的網路類別。
// 需要 `WEBOS_TEST_KICAD_CLI`；沒設定就跳過。所有規則的嚴重度都設成 warning（網路類別另外定義 ClassA、ClassB）。
import { describe, expect, it } from 'vitest';
import { kicadCli, fs, path, runKicadCli, workDir } from '@webos/eda-core/testing/env';
import { DEFAULT_SEVERITIES, buildGraph, compareErc, ercSettingsFromProject, ercToKicadJson, runErc, type KicadErcJson } from './index';
import { loadFrom, read } from './oracle-util';

const cli = kicadCli();
const FIXTURES = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'erc');

const proFile = (): string =>
  JSON.stringify({
    erc: { rule_severities: Object.fromEntries(Object.keys(DEFAULT_SEVERITIES).map((k) => [k, 'warning'])), erc_exclusions: [] },
    net_settings: { classes: [{ name: 'Default', priority: 2147483647 }, { name: 'ClassA', priority: 0 }, { name: 'ClassB', priority: 1 }], meta: { version: 4 }, netclass_assignments: null, netclass_patterns: [] },
    meta: { version: 3 },
  });

/** 這些規則在合成原理圖裡 kicad-cli 也會報（與要驗證的規則無關），或還沒做：不比對。 */
const IGNORE = new Set(['simulation_model_issue', 'extra_units', 'unit_value_mismatch', 'bus_entry_needed', 'bus_label_syntax', 'bus_to_bus_conflict', 'bus_definition_conflict', 'conflicting_netclasses']);

/**
 * 同一個 net 上有多支同型別腳位（或多個只差大小寫的標籤）時，KiCad 報哪一支取決於內部指標順序，無法從輸出還原
 * （真實專案的選法以 `oracle.test.ts` 為準）；這幾個原理圖只比對其他規則。
 */
const ORDER_AMBIGUOUS: Record<string, string[]> = {
  g_var2: ['pin_to_pin', 'power_pin_not_driven'],
  g_var3: ['pin_to_pin', 'power_pin_not_driven', 'similar_labels'],
  h_two: ['power_pin_not_driven'],
  h_hid3: ['power_pin_not_driven'],
};

describe.skipIf(!cli)('kicad-cli oracle: ERC rules on synthetic schematics', () => {
  const names = fs.readdirSync(FIXTURES, { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.kicad_sch')).map((d) => d.name.replace(/\.kicad_sch$/, ''));
  for (const name of names) {
    it(name, () => {
      const dir = workDir(`sch-erc-syn-${name}`);
      fs.copyFileSync(path.join(FIXTURES, `${name}.kicad_sch`), path.join(dir, `${name}.kicad_sch`));
      fs.writeFileSync(path.join(dir, `${name}.kicad_pro`), proFile());
      runKicadCli(dir, ['sch', 'erc', '--severity-all', '--format', 'json', '-o', 'o.json', `${name}.kicad_sch`]);
      const oracle = JSON.parse(read(path.join(dir, 'o.json'))) as KicadErcJson;
      const { design, project, context } = loadFrom(dir, `${name}.kicad_sch`);
      const ours = ercToKicadJson(runErc(buildGraph(design), { settings: ercSettingsFromProject(project), context }));
      const diff = compareErc(oracle, ours, { ignoreTypes: new Set([...IGNORE, ...(ORDER_AMBIGUOUS[name] ?? [])]) });
      expect(diff.onlyOracle.map((x) => `${x.v.type} ${x.v.description} | ${x.v.items.map((i) => i.description).join(' ; ')}`)).toEqual([]);
      expect(diff.onlyOurs.map((x) => `${x.v.type} ${x.v.description} | ${x.v.items.map((i) => i.description).join(' ; ')}`)).toEqual([]);
    }, 300_000);
  }
});
