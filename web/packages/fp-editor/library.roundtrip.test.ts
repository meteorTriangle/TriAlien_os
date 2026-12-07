// 官方函式庫往返（D14-8）：每個 `.kicad_mod` 讀進 `FootprintDoc` 再寫出，位元組要與原檔完全相同（KiCad 10 官方庫就是 KiCad 自己寫的格式）。
// 需要官方函式庫語料（`KICAD_CORPUS`，預設 ~/kicad-corpus）；沒有就跳過。預設取樣，`KICAD_CORPUS_FULL=1` 跑完整 15,468 個。
import { describe, expect, it } from 'vitest';
import { FootprintDoc } from '@webos/eda-core';
import { corpusRoot, fs, path, sample, walk } from '@webos/eda-core/testing/env';

const root = corpusRoot();

describe.skipIf(!root)('official footprint libraries round-trip byte for byte', () => {
  it('parse → serialize is the identity', () => {
    const files = sample(walk(path.join(root!, 'footprints'), (n) => n.endsWith('.kicad_mod')), 20);
    expect(files.length).toBeGreaterThan(50);
    const bad: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      if (FootprintDoc.parse(text).serialize() !== text) bad.push(path.basename(f));
    }
    expect(bad, `${bad.length} of ${files.length} differ: ${bad.slice(0, 10).join(', ')}`).toEqual([]);
  }, 600_000);
});
