import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { parse } from '../sexpr/parse';
import { SList } from '../sexpr/types';
import { decodeEmbeddedData, embeddedRefName, findEmbeddedData } from './embedded';
import { ZstdError, isZstd, zstdDecompress } from './zstd';

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../fixtures/zstd/${name}`, import.meta.url)));
const join = (...p: string[]): string => p.join('/');

/** 產生 fixtures 用的資料（與產生時的腳本相同；壓縮檔由 zstd 1.5.5 CLI 產生）。 */
function sample(kind: 'text' | 'random' | 'rle', n: number): Uint8Array {
  let s = 0x2545f491;
  const rnd = (): number => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s;
  };
  const out = new Uint8Array(n);
  if (kind === 'random') {
    for (let i = 0; i < n; i++) out[i] = rnd() & 255;
    return out;
  }
  if (kind === 'rle') {
    out.fill(65, 0, n >> 1);
    out.fill(0, n >> 1);
    return out;
  }
  const words = ['CARTESIAN_POINT', 'DIRECTION', 'VECTOR', 'AXIS2_PLACEMENT_3D', 'ADVANCED_FACE', 'FACE_BOUND', 'EDGE_LOOP', 'ORIENTED_EDGE'];
  let t = '';
  let id = 1;
  while (t.length < n) t += `#${id++}=${words[rnd() % words.length]}('',(${(rnd() % 20000) / 1000 - 10},${(rnd() % 2000) / 1000},${rnd() % 7 === 0 ? '0.' : (rnd() % 100) / 10}));\n`;
  for (let i = 0; i < n; i++) out[i] = t.charCodeAt(i);
  return out;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

describe('zstd 解壓（RFC 8878）', () => {
  const text = sample('text', 150000);
  it.each(['text-1.zst', 'text-3.zst', 'text-19.zst', 'text-fast4.zst', 'text-9-nocheck.zst'])('%s：多個 block、Huffman 文字、FSE 序列與沿用表', (name) => {
    const z = fixture(name);
    expect(isZstd(z)).toBe(true);
    expect(same(zstdDecompress(z), text)).toBe(true);
  });

  it('raw literals / RLE blocks / tiny and empty frames / two frames', () => {
    expect(same(zstdDecompress(fixture('random.zst')), sample('random', 20000))).toBe(true);
    expect(same(zstdDecompress(fixture('rle.zst')), sample('rle', 300000))).toBe(true);
    expect(new TextDecoder().decode(zstdDecompress(fixture('small.zst')))).toBe('hello, zstd\n');
    expect(zstdDecompress(fixture('empty.zst')).length).toBe(0);
    const two = zstdDecompress(fixture('two-frames.zst'));
    expect(new TextDecoder().decode(two.subarray(0, 12))).toBe('hello, zstd\n');
    expect(same(two.subarray(12), sample('rle', 300000))).toBe(true);
  });

  it('skips skippable frames', () => {
    const skip = Uint8Array.of(0x50, 0x2a, 0x4d, 0x18, 3, 0, 0, 0, 1, 2, 3);
    const small = fixture('small.zst');
    const z = new Uint8Array(skip.length + small.length);
    z.set(skip);
    z.set(small, skip.length);
    expect(new TextDecoder().decode(zstdDecompress(z))).toBe('hello, zstd\n');
  });

  it('rejects corrupt or unsupported data without hanging', () => {
    expect(() => zstdDecompress(Uint8Array.of(1, 2, 3, 4, 5))).toThrow(ZstdError);
    const z = fixture('text-3.zst');
    // 截斷
    expect(() => zstdDecompress(z.subarray(0, z.length >> 1))).toThrow(ZstdError);
    // 字典（Dictionary_ID_flag = 1、ID = 7）
    expect(() => zstdDecompress(Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x21, 7, 0, 1, 0, 0))).toThrow(/dictionar/);
    // 隨機改壞位元組：一定是丟 ZstdError 或得到不同的內容，不會掛住或丟其他例外
    let s = 7;
    for (let k = 0; k < 200; k++) {
      const bad = z.slice();
      s = (s * 1103515245 + 12345) >>> 0;
      const at = 6 + (s % (bad.length - 10));
      bad[at] = bad[at]! ^ (1 + ((s >>> 8) % 255));
      try {
        const out = zstdDecompress(bad);
        expect(out.length).toBeLessThan(1 << 30);
      } catch (e) {
        expect(e).toBeInstanceOf(ZstdError);
      }
    }
  });
});

describe('KiCad 內嵌檔案（kicad-embed://）', () => {
  it('finds the file in the footprint first, then the board', () => {
    const fp = parse('(footprint "X" (embedded_files (file (name "a.step") (type model) (data |AAEC|))))') as SList;
    const board = parse('(kicad_pcb (embedded_files (file (name "b.step") (type model) (data |AwQF|))))') as SList;
    expect(embeddedRefName('kicad-embed://a.step')).toBe('a.step');
    expect(embeddedRefName('${KICAD10_3DMODEL_DIR}/x.step')).toBeNull();
    expect(findEmbeddedData([fp, board], 'a.step')).toBe('AAEC');
    expect(findEmbeddedData([fp, board], 'b.step')).toBe('AwQF');
    expect(findEmbeddedData([fp, board], 'c.step')).toBeNull();
    // 不是 zstd 的資料原樣回傳
    expect([...decodeEmbeddedData('AAEC')]).toEqual([0, 1, 2]);
  });

  const WREN = join(homedir(), 'kicad-corpus', 'demos', 'vme-wren', 'wren.pretty');
  it.skipIf(!existsSync(WREN))('decodes every embedded STEP model of the vme-wren footprints (KiCad 10.0.8 demo)', () => {
    let n = 0;
    for (const f of readdirSync(WREN).filter((x) => x.endsWith('.kicad_mod'))) {
      const root = parse(readFileSync(join(WREN, f), 'utf8')) as SList;
      for (const file of root.child('embedded_files')?.children('file') ?? []) {
        if (file.text('type') !== 'model') continue;
        const name = file.text('name')!;
        const step = new TextDecoder().decode(decodeEmbeddedData(findEmbeddedData([root], name)!));
        expect(step.startsWith('ISO-10303-21;'), `${f} ${name}`).toBe(true);
        expect(step.trimEnd().endsWith('END-ISO-10303-21;'), `${f} ${name}`).toBe(true);
        n++;
      }
    }
    expect(n).toBe(33);
  }, 120000);

  const BOARDS = ['vme-wren/vme-wren.kicad_pcb', 'royalblue54L_feather/RoyalBlue54L-Feather.kicad_pcb'].map((b) => join(homedir(), 'kicad-corpus', 'demos', b));
  it.skipIf(!BOARDS.every(existsSync))('resolves every kicad-embed:// model reference of the demo boards (footprint first, then board)', () => {
    let n = 0;
    for (const b of BOARDS) {
      const board = parse(readFileSync(b, 'utf8')) as SList;
      for (const fp of board.children('footprint')) {
        for (const m of fp.children('model')) {
          const name = embeddedRefName(m.argText(0) ?? '');
          if (!name) continue;
          const data = findEmbeddedData([fp, board], name);
          expect(data, `${b} ${name}`).not.toBeNull();
          const step = new TextDecoder().decode(decodeEmbeddedData(data!).subarray(0, 13));
          expect(step, `${b} ${name}`).toBe('ISO-10303-21;');
          n++;
        }
      }
    }
    expect(n).toBe(164 + 6);
  }, 120000);
});
