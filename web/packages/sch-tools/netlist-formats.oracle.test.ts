// 非 KiCad 格式的網表（OrcadPCB2、CADSTAR、PADS、Allegro）與 kicad-cli 逐字比對（12 個官方示範專案）。
// 需要 `WEBOS_TEST_KICAD_CLI` 與官方語料；沒設定就跳過。檔頭的日期與來源路徑不同，比對前先正規化。
import { describe, expect, it } from 'vitest';
import { corpusRoot, kicadCli, path, runKicadCli, workDir } from '@webos/eda-core/testing/env';
import { exportNetlist, type NetlistFormat } from './index';
import { PROJECTS, copyProject, loadFrom, read } from './oracle-util';

const cli = kicadCli();
const corpus = corpusRoot();
const T = 600_000;

const norm = (s: string): string =>
  s
    .replace(/created {2}[0-9T:-]+/, 'created X')
    .replace(/^\.TIM .*$/m, '.TIM X')
    .replace(/^\(Date: .*$/m, '(Date: X)')
    .replace(/^\(Source: .*$/m, '(Source: X)');

/** Allegro `$PACKAGES` 的條目：名稱 → 元件列表。 */
function packages(text: string): Map<string, string[]> {
  const body = text.slice(text.indexOf('$PACKAGES') + 9, text.indexOf('$A_PROPERTIES'));
  const out = new Map<string, string[]>();
  for (const m of body.matchAll(/^! '([^']*)' [^;]*; ([^!]*?)(?=^! |$(?![\s\S]))/gm)) out.set(m[1]!, m[2]!.split(/,\s*/).map((r) => r.trim()).filter(Boolean));
  return out;
}

/**
 * kicad-cli 的 Allegro 輸出在這三個專案上會漏掉幾個與同組元件名稱相同的零件（`$PACKAGES` 只列第一個，其餘不見；它們仍在
 * `$A_PROPERTIES` 與 `$NETS`），規則沒弄清楚（D12A-81）。這幾個專案只比對 `$PACKAGES` 以外的部分，`$PACKAGES` 檢查名稱相同、
 * kicad-cli 列出的元件都在我們的輸出裡。
 */
const ALLEGRO_DROPS = new Set(['kit-dev-coldfire-xilinx_5213', 'One-Air-Max', 'CM5_MINIMA_3']);

describe.skipIf(!cli || !corpus)('kicad-cli oracle: OrcadPCB2 / CADSTAR / PADS / Allegro netlists are identical', () => {
  for (const rel of PROJECTS) {
    const name = path.basename(rel);
    it(rel, () => {
      const src = path.join(corpus!, 'demos', rel + '.kicad_sch');
      const dir = workDir(`sch-nl-${name}`);
      copyProject(path.dirname(src), dir);
      const { design } = loadFrom(dir, `${name}.kicad_sch`);
      for (const format of ['orcadpcb2', 'cadstar', 'pads', 'allegro'] as NetlistFormat[]) {
        runKicadCli(dir, ['sch', 'export', 'netlist', '--format', format, '-o', `o.${format}`, `${name}.kicad_sch`]);
        const oracle = norm(read(path.join(dir, `o.${format}`)));
        const ours = norm(exportNetlist(design, { format }));
        if (format === 'allegro' && ALLEGRO_DROPS.has(name)) {
          const strip = (s: string): string => s.slice(0, s.indexOf('$PACKAGES')) + s.slice(s.indexOf('$A_PROPERTIES'));
          expect(strip(ours)).toBe(strip(oracle));
          const mine = packages(ours);
          const theirs = packages(oracle);
          expect(theirs.size).toBeGreaterThan(20);
          expect([...mine.keys()]).toEqual([...theirs.keys()]);
          for (const [k, refs] of theirs) expect(mine.get(k)).toEqual(expect.arrayContaining(refs));
        } else {
          expect(ours).toBe(oracle);
        }
      }
    }, T);
  }
});
