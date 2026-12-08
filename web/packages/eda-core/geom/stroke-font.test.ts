// 筆畫字型的外框對 KiCad 10.0.8 的實測（scripts/kicad-oracle/textbox.py：pcbnew 的 GetEffectiveTextShape 外框；
// fixtures/stroke-text-kicad.json 是規格與量得的外框，只有數字，沒有字形資料）。
import { describe, expect, it } from 'vitest';
import { fs, path } from '../testing/env';
import { strokeAdvanceUnits, strokeTextBox, strokeTextCorners } from './stroke-font';

interface Row {
  text: string;
  size: [number, number];
  thickness: number;
  h: 'left' | 'center' | 'right';
  v: 'top' | 'center' | 'bottom';
  mirror?: boolean;
  angle?: number;
  italic?: boolean;
  bold?: boolean;
  shape: [number, number, number, number];
}

const rows = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures/stroke-text-kicad.json'), 'utf8')) as Row[];

describe('stroke font text box vs KiCad 10.0.8', () => {
  it('matches the measured boxes (all printable ASCII, justification, multi-line, italic, 90° rotation, ~{} ^{} _{} markup)', () => {
    let worst = 0;
    let n = 0;
    const bad: string[] = [];
    for (const r of rows) {
      // 斜轉角（30°）時 KiCad 量的是轉過的筆畫本身的外框，我們只有外框盒，不比
      if ((r.angle ?? 0) % 90 !== 0) continue;
      n++;
      const spec = { text: r.text, width: r.size[0], height: r.size[1], thickness: r.thickness, hJustify: r.h, vJustify: r.v, mirror: r.mirror, italic: r.italic, bold: r.bold };
      const c = strokeTextCorners(spec, { x: 0, y: 0 }, r.angle ?? 0);
      if (!c) {
        if (r.shape.some((v) => v !== 0)) bad.push(`${JSON.stringify(r.text)}: no box`);
        continue;
      }
      const got = [Math.min(...c.map((p) => p.x)), Math.min(...c.map((p) => p.y)), Math.max(...c.map((p) => p.x)), Math.max(...c.map((p) => p.y))];
      // 誤差以字高的比例計（大字 21 mm 與小字 1 mm 同一標準）。斜體以墨跡盒的角錯切，圓弧筆畫（p 的右上）
      // 實際沒到角上，外框會多出最多半個字型單位（1/42 字高）
      const err = Math.max(...got.map((v, i) => Math.abs(v - r.shape[i]!))) / r.size[1];
      const tol = r.italic ? 1 / 40 : 2e-3;
      if (!r.italic) worst = Math.max(worst, err);
      if (err > tol) bad.push(`${JSON.stringify({ ...r, shape: undefined })}: got ${got.map((v) => v.toFixed(4))} want ${r.shape.join(',')}`);
    }
    expect(n).toBeGreaterThan(560);
    expect(bad).toEqual([]);
    expect(worst).toBeLessThan(2e-3);
  });

  it('advance width is whole font units', () => {
    expect(strokeAdvanceUnits('')).toBe(0);
    expect(Number.isInteger(strokeAdvanceUnits('Hello, World!'))).toBe(true);
    expect(strokeTextBox({ text: '   ', width: 1, height: 1, thickness: 0.15 })).toBeUndefined();
  });
});
