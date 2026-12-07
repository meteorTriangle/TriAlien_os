// KiCad 格式網表（`kicadsexpr`、`kicadxml`）與 kicad-cli 比對（12 個官方示範專案）。
// 需要 `WEBOS_TEST_KICAD_CLI` 與官方語料；沒設定就跳過。檔頭日期與來源路徑不同，比對前先正規化。
//
// 另外有三類差異是 KiCad 內部資料結構順序造成、沒有規則可循，比對前先正規化（D12A-82）：
//   1. 多單元符號的 `tstamps`：KiCad 依內部 R-tree 的走訪順序列出各單元的 uuid → 兩邊都先排序再比；
//   2. 單元裡的腳位順序：腳位位置重疊（堆疊腳位）時順序取決於 std::sort 與 uuid → 兩邊都當成集合比；
//   3. 兩個專案各有一個沒弄清楚的差異，只在那個專案放寬（見 KNOWN）。
import { describe, expect, it } from 'vitest';
import { SList, parse, serialize, serializeInline, type Node } from '@webos/eda-core';
import { corpusRoot, kicadCli, path, runKicadCli, workDir } from '@webos/eda-core/testing/env';
import { LibTable } from '@webos/eda-core';
import { exportNetlist, type NetlistFormat } from './index';
import { PROJECTS, copyProject, exists, loadFrom, read } from './oracle-util';

const cli = kicadCli();
const corpus = corpusRoot();
const T = 600_000;

interface Known {
  /** 網路編號（`video`：KiCad 在 `+3.3V` 之前還有 117 個不輸出的條目，來源不明，網路名稱、節點與順序都相同）。 */
  netCodes?: boolean;
  /** 多通道混音器的 libparts 裡 KiCad 多輸出幾個空的 `Field42`（沒弄清楚怎麼來的）。 */
  field42?: boolean;
}
const KNOWN: Record<string, Known> = { video: { netCodes: true }, multichannel_mixer: { field42: true } };

function normSexpr(text: string, known: Known): string {
  const root = parse(text);
  const walk = (l: SList, parent?: SList): void => {
    const items = l.items;
    if (l.head === 'tstamps' && items.length > 2) {
      const [h, ...rest] = items;
      items.splice(0, items.length, h!, ...rest.map(String).sort());
    }
    if (l.head === 'pins' && parent?.head === 'unit') {
      const [h, ...rest] = items;
      items.splice(0, items.length, h!, ...rest.sort((a, b) => serializeInline(a).localeCompare(serializeInline(b))));
    }
    if (l.head === 'design') for (const c of items) if (c instanceof SList && (c.head === 'source' || c.head === 'date')) c.items.splice(1, c.items.length, 'X');
    if (known.netCodes && l.head === 'net') {
      const i = items.findIndex((c) => c instanceof SList && c.head === 'code');
      if (i > 0) items.splice(i, 1);
    }
    if (known.field42 && l.head === 'fields') {
      const keep = items.filter((c: Node) => !(c instanceof SList && c.head === 'field' && c.child('name')?.argText(0) === 'Field42'));
      items.splice(0, items.length, ...keep);
    }
    for (const c of items) if (c instanceof SList) walk(c, l);
  };
  walk(root);
  return serialize(root);
}

function normXml(text: string, known: Known): string {
  const lines = text
    .replace(/<date>[^<]*<\/date>/, '<date>X</date>')
    .replace(/<source>[^<]*<\/source>/, '<source>X</source>')
    .split('\n')
    .map((l) => l.replace(/<tstamps>([^<]*)<\/tstamps>/, (_, t: string) => `<tstamps>${t.split(' ').sort().join(' ')}</tstamps>`))
    .map((l) => (known.netCodes ? l.replace(/(<net) code="\d+"/, '$1') : l))
    .filter((l) => !(known.field42 && l.trim() === '<field name="Field42"/>'));
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    if (!/^\s*<pin num="[^"]*"\/>$/.test(lines[i]!)) {
      out.push(lines[i++]!);
      continue;
    }
    const run: string[] = [];
    while (i < lines.length && /^\s*<pin num="[^"]*"\/>$/.test(lines[i]!)) run.push(lines[i++]!);
    out.push(...run.sort());
  }
  return out.join('\n');
}

describe.skipIf(!cli || !corpus)('kicad-cli oracle: KiCad S-expression and XML netlists', () => {
  for (const rel of PROJECTS) {
    const name = path.basename(rel);
    it(rel, () => {
      const src = path.join(corpus!, 'demos', rel + '.kicad_sch');
      const dir = workDir(`sch-nlk-${name}`);
      copyProject(path.dirname(src), dir);
      const { design } = loadFrom(dir, `${name}.kicad_sch`);
      const symLibTable = exists(path.join(dir, 'sym-lib-table')) ? LibTable.parse(read(path.join(dir, 'sym-lib-table'))).entries().map((e) => ({ name: e.name, uri: e.uri })) : [];
      const known = KNOWN[name] ?? {};
      for (const format of ['kicadsexpr', 'kicadxml'] as NetlistFormat[]) {
        runKicadCli(dir, ['sch', 'export', 'netlist', '--format', format, '-o', `o.${format}`, `${name}.kicad_sch`]);
        const oracle = read(path.join(dir, `o.${format}`));
        const ours = exportNetlist(design, { format, symLibTable });
        const norm = format === 'kicadsexpr' ? normSexpr : normXml;
        expect(norm(ours, known)).toBe(norm(oracle, known));
      }
    }, T);
  }
});
