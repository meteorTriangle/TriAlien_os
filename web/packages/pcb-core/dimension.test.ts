import { describe, expect, it } from 'vitest';
import { BoardDoc } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { dimensionEditPoints } from './dimension';

const DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'edit', 'draw');
const dimOf = (name: string) => {
  const doc = BoardDoc.parse(fs.readFileSync(path.join(DIR, `${name}.kicad_pcb`), 'utf8'));
  const d = doc.root.children('dimension')[0];
  if (!d) throw new Error('no dimension');
  return d;
};

describe('dimensionEditPoints（rec-pcb10 pn-dim）', () => {
  it('對齊標註：兩個量測點、橫桿兩端、文字位置', () => {
    expect(dimensionEditPoints(dimOf('dim-al'))).toEqual([
      { x: 91, y: 93 },
      { x: 96, y: 93 },
      { x: 91, y: 91.5 },
      { x: 96, y: 91.5 },
      { x: 93.5, y: 90.4 },
    ]);
  });

  it('沒錄到的種類（中心、半徑、引線）不畫', () => {
    expect(dimensionEditPoints(dimOf('dim-ctr'))).toEqual([]);
    expect(dimensionEditPoints(dimOf('dim-rad'))).toEqual([]);
    expect(dimensionEditPoints(dimOf('leader'))).toEqual([]);
  });
});
