import { describe, expect, it } from 'vitest';
import { errorText, isCanceled, isConflict } from './errors';

describe('errorText', () => {
  it('translates VFS path errors', () => {
    expect(errorText(new Error('rename "user:/a.txt": already exists'))).toBe('「user:/a.txt」已存在');
    expect(errorText(new Error('stat "user:/x": not found'))).toBe('「user:/x」找不到');
    expect(errorText(new Error('open "user:/../etc": path escapes volume'))).toBe('「user:/../etc」權限不足');
  });

  it('decodes quoted paths', () => {
    expect(errorText(new Error('stat "user:/a \\"b\\"": not found'))).toBe('「user:/a "b"」找不到');
  });

  it('translates plain messages and keeps unknown ones', () => {
    expect(errorText(new Error('file too large'))).toBe('檔案太大');
    expect(errorText('canceled')).toBe('已取消');
    expect(errorText(new Error('something odd'))).toBe('something odd');
    expect(errorText(null)).toBe('發生錯誤');
    expect(errorText({})).toBe('發生錯誤');
  });

  it('isConflict / isCanceled', () => {
    expect(isConflict(new Error('file already exists'))).toBe(true);
    expect(isConflict(new Error('move "user:/a": already exists'))).toBe(true);
    expect(isConflict(new Error('not found'))).toBe(false);
    expect(isCanceled(new Error('canceled'))).toBe(true);
    expect(isCanceled(new Error('network error'))).toBe(false);
  });
});
