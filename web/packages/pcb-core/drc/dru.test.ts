// .kicad_dru 的解析與編譯失敗（15-F2b）：KiCad 10.0.8 的實驗板 edge 用 `(min 1)`（沒有單位）時 GUI 顯示
// 「DRC incomplete: could not compile custom design rules」、kicad-cli 整個檔案都不用（rec-pcb18）；dp 的 `0.5mm` 正常。
import { describe, expect, it } from 'vitest';
import { druCompileError, druValue, parseDru } from './dru';

describe('custom rules', () => {
  const edge = "(version 1)\n(rule edge_e (constraint edge_clearance (min 1)) (condition \"A.NetName == 'E'\"))\n";
  const dp = "(version 1)\n(rule \"ci\"\n  (condition \"A.NetName == '/pcie-z'\")\n  (constraint clearance (min 0.5mm)))\n";

  it('reads values with units', () => {
    expect(druValue('0.5mm')).toBe(0.5);
    expect(druValue('4mil')).toBeCloseTo(0.1016, 9);
    expect(parseDru(dp)).toHaveLength(1);
    expect(parseDru(dp)[0]!.constraints[0]).toMatchObject({ type: 'clearance', min: 0.5 });
  });

  it('rejects the whole file when a length has no units (KiCad: could not compile)', () => {
    expect(druCompileError(dp)).toBeNull();
    expect(druCompileError(edge)).toMatch(/Missing units/);
    expect(parseDru(edge)).toEqual([]);
    expect(druCompileError('(version 1)\n(rule a (constraint clearance (min 0.2mm))')).not.toBeNull();
  });
});
