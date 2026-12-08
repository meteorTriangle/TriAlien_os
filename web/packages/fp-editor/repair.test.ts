import { describe, expect, it } from 'vitest';
import { parse, serialize, type SList } from '@webos/eda-core';
import { duplicateUuidItems, repairMessage, replaceDuplicateUuids } from './repair';

const FP = `(footprint "X" (version 20241229) (generator "pcbnew") (layer "F.Cu") (uuid "aaaa")
  (property "Reference" "REF**" (at 0 0 0) (layer "F.SilkS") (uuid "pppp"))
  (fp_line (start 0 0) (end 1 0) (layer "F.SilkS") (uuid "pppp"))
  (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (uuid "aaaa"))
  (pad "2" smd rect (at 2 0) (size 1 1) (layers "F.Cu") (uuid "bbbb"))
)`;

describe('Repair Footprint', () => {
  it('封裝先佔、焊盤其次，重複的換新', () => {
    const root: SList = parse(FP);
    const dup = duplicateUuidItems(root);
    // 焊盤 1 跟封裝重複 → 焊盤換；fp_line 跟 Reference 重複 → 圖形換（欄位比圖形先）
    expect(dup.map((d) => d.head)).toEqual(['pad', 'fp_line']);
    let i = 0;
    expect(replaceDuplicateUuids(dup, () => `new-${++i}`)).toBe(2);
    expect(root.children('pad').map((p) => p.text('uuid'))).toEqual(['new-1', 'bbbb']);
    expect(root.child('fp_line')?.text('uuid')).toBe('new-2');
    expect(serialize(root)).toContain('"new-2"');
    expect(duplicateUuidItems(root)).toEqual([]);
  });
  it('訊息', () => {
    expect(repairMessage(0)).toEqual({ text: 'No footprint problems found.', details: '' });
    expect(repairMessage(3).text).toBe('3 potential problems repaired.');
  });
});
