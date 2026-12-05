import { describe, expect, it } from 'vitest';
import { createZip, extractZip, sanitizeZipPath } from './zip';

describe('zip archive/unarchive', () => {
  it('round-trips multiple files including binary and UTF-8 names', async () => {
    const enc = new TextEncoder();
    const entries = [
      { name: 'demo/demo.kicad_pro', data: enc.encode('{"meta":{"version":1}}') },
      { name: 'demo/原理圖.kicad_sch', data: enc.encode('(kicad_sch (version 20250114) '.repeat(20) + ')') },
      { name: 'demo/empty.txt', data: new Uint8Array(0) },
    ];
    const zip = await createZip(entries);
    const out = await extractZip(zip);
    expect(out.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    for (let i = 0; i < entries.length; i++) expect(out[i].data).toEqual(entries[i].data);
  });

  it('rejects path traversal and corrupt archives', async () => {
    expect(() => sanitizeZipPath('../evil.txt')).toThrow(/unsafe/);
    expect(() => sanitizeZipPath('a/../../b')).toThrow(/unsafe/);
    await expect(extractZip(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow(/EOCD/);
  });
});

describe('large entries', () => {
  it('round-trips data larger than the stream buffers', async () => {
    const data = new TextEncoder().encode(Array.from({ length: 200000 }, (_, i) => `(wire ${i * 7919})`).join('\n'));
    const [out] = await extractZip(await createZip([{ name: 'big.kicad_sch', data }]));
    expect(out!.data.length).toBe(data.length);
    expect(out!.data.every((b, i) => b === data[i])).toBe(true); // toEqual 比對大型陣列太慢
  }, 10000);
});
