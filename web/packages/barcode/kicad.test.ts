// 條碼編碼與 KiCad 10.0.8 的比對（D15-10）：fixtures/kicad10-symbols.json 是 kicad-cli 匯出的 SVG 還原出的模組格
// （QR、Micro QR、Data Matrix、Code 128、Code 39 各種文字與錯誤更正等級）。Data Matrix 有 4 個內容不同但大小相同
// 的已知差異（KiCad 把 C40／Text 段湊不滿三個的 1–2 個字用 ASCII 放在段前，我們放在段後）。
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/kicad10-symbols.json';
import { encodeBarcode, moduleRects, type BarcodeKind, type EcLevel } from './index';

interface Sym {
  kind: BarcodeKind;
  text: string;
  ecc?: EcLevel;
  rows: string[];
}

const symbols = (fixture as { symbols: Sym[] }).symbols;
const KNOWN_DM_DIFF = new Set(['ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz', 'AAAAAAAAAAAAAAAAAAAA', 'hello world']);

const ours = (s: Sym): string[] | null => encodeBarcode(s.kind, s.text, s.ecc ?? 'L')?.dark.map((r) => r.map((v) => (v ? '1' : '0')).join('')) ?? null;

describe('barcode vs KiCad 10.0.8', () => {
  for (const kind of ['qr', 'microqr', 'code128', 'code39', 'datamatrix'] as const) {
    const list = symbols.filter((s) => s.kind === kind);
    it(`${kind}: ${list.length} symbols`, () => {
      expect(list.length).toBeGreaterThan(0);
      const diff: string[] = [];
      for (const s of list) {
        const g = ours(s);
        expect(g, `${kind} ${JSON.stringify(s.text)}`).not.toBeNull();
        // 大小一律相同
        expect([g!.length, g![0]!.length], `${kind} ${JSON.stringify(s.text)} size`).toEqual([s.rows.length, s.rows[0]!.length]);
        if (g!.join('\n') !== s.rows.join('\n')) diff.push(s.text);
      }
      if (kind === 'datamatrix') expect(new Set(diff)).toEqual(new Set(diff.filter((t) => KNOWN_DM_DIFF.has(t))));
      else expect(diff).toEqual([]);
    });
  }
});

describe('moduleRects', () => {
  it('merges horizontal runs and fills the size exactly', () => {
    const sym = { rows: 2, cols: 4, dark: [[true, true, false, true], [false, true, true, true]] };
    expect(moduleRects(sym, 0, 0, 8, 2)).toEqual([
      { x: 0, y: 0, w: 4, h: 1 },
      { x: 6, y: 0, w: 2, h: 1 },
      { x: 2, y: 1, w: 6, h: 1 },
    ]);
  });
  it('empty text encodes to nothing', () => {
    expect(encodeBarcode('qr', '')).toBeNull();
    expect(encodeBarcode('code39', 'abc')).toBeNull();
  });
});
