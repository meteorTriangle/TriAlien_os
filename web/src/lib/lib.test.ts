import { describe, expect, it } from 'vitest';
import { formatBytes, formatClock, formatDate, formatDuration, formatRate } from './format';
import { extOf, fileIcon, isText, mediaKind } from './filetypes';
import {
  baseName,
  breadcrumbs,
  fileUrl,
  isInTrash,
  isRoot,
  isTrashItem,
  joinPath,
  nameError,
  parentOf,
  parseTrashName,
  splitPath,
  trashPath,
  uniqueName,
} from './paths';

describe('paths', () => {
  it('splitPath', () => {
    expect(splitPath('user:/a/b')).toEqual({ volume: 'user', path: '/a/b' });
    expect(splitPath('user:/')).toEqual({ volume: 'user', path: '/' });
    expect(splitPath('/a/b')).toBeNull();
    expect(splitPath(':/a')).toBeNull();
    expect(splitPath('nocolon')).toBeNull();
  });

  it('parentOf / baseName / isRoot', () => {
    expect(parentOf('user:/a/b')).toBe('user:/a');
    expect(parentOf('user:/a')).toBe('user:/');
    expect(parentOf('user:/')).toBe('user:/');
    expect(parentOf('user:/a/b/')).toBe('user:/a');
    expect(baseName('user:/a/b.txt')).toBe('b.txt');
    expect(baseName('user:/')).toBe('user');
    expect(isRoot('user:/')).toBe(true);
    expect(isRoot('user:/a')).toBe(false);
  });

  it('joinPath', () => {
    expect(joinPath('user:/', 'a')).toBe('user:/a');
    expect(joinPath('user:/x', 'a')).toBe('user:/x/a');
  });

  it('breadcrumbs', () => {
    expect(breadcrumbs('user:/a/b')).toEqual([
      { label: 'user', path: 'user:/' },
      { label: 'a', path: 'user:/a' },
      { label: 'b', path: 'user:/a/b' },
    ]);
    expect(breadcrumbs('bad')).toEqual([]);
  });

  it('nameError 拒絕危險名稱', () => {
    expect(nameError('ok.txt')).toBeNull();
    expect(nameError('中文 檔名.md')).toBeNull();
    for (const bad of ['', '   ', '.', '..', 'a/b', '..\\x', 'a\x00b', 'a\nb', 'a\x7f', 'x'.repeat(256), '中'.repeat(86)]) {
      expect(nameError(bad), JSON.stringify(bad)).not.toBeNull();
    }
    expect(nameError('x'.repeat(255))).toBeNull();
  });

  it('uniqueName', () => {
    expect(uniqueName('a.txt', new Set())).toBe('a.txt');
    expect(uniqueName('a.txt', new Set(['a.txt']))).toBe('a (2).txt');
    expect(uniqueName('a.txt', new Set(['a.txt', 'a (2).txt']))).toBe('a (3).txt');
    expect(uniqueName('dir', new Set(['dir']))).toBe('dir (2)');
    expect(uniqueName('.bashrc', new Set(['.bashrc']))).toBe('.bashrc (2)');
  });

  it('trash helpers', () => {
    expect(trashPath('user')).toBe('user:/.trash');
    expect(isTrashItem('user:/.trash/a.20250101T000000-deadbeef')).toBe(true);
    expect(isTrashItem('user:/.trash/a/b')).toBe(false);
    expect(isTrashItem('user:/.trash')).toBe(false);
    expect(isTrashItem('user:/.trashx/a')).toBe(false);
    expect(isInTrash('user:/.trash')).toBe(true);
    expect(isInTrash('user:/.trash/a/b')).toBe(true);
    expect(isInTrash('user:/.trashy')).toBe(false);
    expect(isInTrash('user:/a/.trash')).toBe(false);
  });

  it('parseTrashName', () => {
    const r = parseTrashName('report.final.pdf.20250102T030405-0123abcd');
    expect(r?.name).toBe('report.final.pdf');
    expect(r?.deletedAt.toISOString()).toBe('2025-01-02T03:04:05.000Z');
    expect(parseTrashName('plain.txt')).toBeNull();
    expect(parseTrashName('.20250102T030405-0123abcd')).toBeNull();
    expect(parseTrashName('a.20250102T030405-XYZ')).toBeNull();
  });
});

describe('format', () => {
  it('formatBytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KiB');
    expect(formatBytes(1536)).toBe('1.5 KiB');
    expect(formatBytes(200 * 1024 * 1024)).toBe('200 MiB');
    expect(formatBytes(-1)).toBe('—');
    expect(formatBytes(NaN)).toBe('—');
    expect(formatRate(2048)).toBe('2.0 KiB/s');
  });

  it('formatDate', () => {
    expect(formatDate('invalid')).toBe('');
    expect(formatDate(new Date(2025, 0, 2, 3, 4))).toBe('2025-01-02 03:04');
  });

  it('formatDuration / formatClock', () => {
    expect(formatDuration(59)).toBe('0 分');
    expect(formatDuration(3700)).toBe('1 小時 1 分');
    expect(formatDuration(90000)).toBe('1 天 1 小時');
    expect(formatDuration(-5)).toBe('—');
    expect(formatClock(5)).toBe('0:05');
    expect(formatClock(65.9)).toBe('1:05');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(NaN)).toBe('0:00');
  });
});

describe('filetypes', () => {
  it('extOf', () => {
    expect(extOf('user:/a/B.JPG')).toBe('.jpg');
    expect(extOf('user:/a/.bashrc')).toBe('');
    expect(extOf('user:/a.dir/file')).toBe('');
  });

  it('mediaKind / isText / fileIcon', () => {
    expect(mediaKind('x.png')).toBe('image');
    expect(mediaKind('x.mp4')).toBe('video');
    expect(mediaKind('x.flac')).toBe('audio');
    expect(mediaKind('x.svg')).toBeNull(); // SVG 可執行腳本：不以 inline 媒體開啟
    expect(mediaKind('x.html')).toBeNull();
    expect(isText('main.go')).toBe(true);
    expect(isText('a.exe')).toBe(false);
    expect(fileIcon('d', true)).toBe('📁');
    expect(fileIcon('a.zip', false)).toBe('🗜️');
    expect(fileIcon('a.bin', false)).toBe('📦');
  });
});

describe('fileUrl', () => {
  it('builds a path-style URL whose last segment is the file name', () => {
    expect(fileUrl('user:/proj/my board.kicad_sch')).toBe('/api/fs/files/user/proj/my%20board.kicad_sch');
    expect(fileUrl('shared:/a/b/c.kicad_pcb')).toBe('/api/fs/files/shared/a/b/c.kicad_pcb');
    expect(fileUrl('user:/a#b?c.kicad_pro')).toBe('/api/fs/files/user/a%23b%3Fc.kicad_pro');
  });
  it('rejects volume roots and malformed paths', () => {
    expect(fileUrl('user:/')).toBeNull();
    expect(fileUrl('nonsense')).toBeNull();
  });
});
