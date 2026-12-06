import { describe, expect, it } from 'vitest';
import { validateLibEntries } from './libtable-dialog';

const e = (name: string, uri = 'x') => ({ name, uri, type: 'KiCad', options: '', descr: '', disabled: false, hidden: false });

describe('庫表驗證', () => {
  it('接受正常的表', () => expect(validateLibEntries([e('a'), e('b')])).toBeNull());
  it('暱稱空白、重複、含冒號或空白', () => {
    expect(validateLibEntries([e('')])).toMatch(/no nickname/);
    expect(validateLibEntries([e('a'), e('a')])).toMatch(/more than once/);
    expect(validateLibEntries([e('a:b')])).toMatch(/must not contain/);
    expect(validateLibEntries([e('a b')])).toMatch(/must not contain/);
  });
  it('路徑不可空白', () => expect(validateLibEntries([e('a', ' ')])).toMatch(/no library path/));
});
