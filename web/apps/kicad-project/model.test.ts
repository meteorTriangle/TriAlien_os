import { describe, expect, it } from 'vitest';
import type { FileInfo } from '../../src/api';
import { classify, isBackup, openerFor, parseRecent, projectTools, projectTree, pushRecent, resolveProject } from './model';

const f = (name: string, is_dir = false, dir = 'user:/proj'): FileInfo => ({ name, path: `${dir}/${name}`, size: 1, mod_time: '', is_dir });

describe('classify', () => {
  it('recognises KiCad files', () => {
    expect(classify('a.kicad_pro', false)).toBe('pro');
    expect(classify('A.KICAD_SCH', false)).toBe('sch');
    expect(classify('lib.pretty', true)).toBe('fplib');
    expect(classify('sym-lib-table', false)).toBe('libtable');
    expect(classify('notes.txt', false)).toBe('other');
    expect(classify('sub', true)).toBe('dir');
  });
});

describe('resolveProject', () => {
  it('finds the files sharing the project stem', () => {
    const files = [f('board.kicad_pro'), f('board.kicad_sch'), f('board.kicad_pcb'), f('other.kicad_sch')];
    expect(resolveProject('user:/proj/board.kicad_pro', files)).toEqual({
      dir: 'user:/proj',
      name: 'board',
      pro: 'user:/proj/board.kicad_pro',
      sch: 'user:/proj/board.kicad_sch',
      pcb: 'user:/proj/board.kicad_pcb',
    });
  });

  it('keeps the opened file even if the listing is stale', () => {
    expect(resolveProject('user:/proj/new.kicad_pro', []).pro).toBe('user:/proj/new.kicad_pro');
  });
});

describe('projectTree', () => {
  it('orders project file, schematic hierarchy, board, libraries, folders and hides backups', () => {
    const files = [
      f('board.kicad_pro'),
      f('board.kicad_sch'),
      f('power.kicad_sch'),
      f('board.kicad_pcb'),
      f('board.kicad_prl'),
      f('board-backups', true),
      f('my.kicad_sym'),
      f('readme.md'),
      f('docs', true),
      f('_autosave-board.kicad_sch'),
    ];
    const p = resolveProject('user:/proj/board.kicad_pro', files);
    const tree = projectTree(p, files, ['user:/proj/board.kicad_sch', 'user:/proj/power.kicad_sch']);
    expect(tree.map((t) => [t.name, t.depth])).toEqual([
      ['board.kicad_pro', 0],
      ['board.kicad_sch', 1],
      ['power.kicad_sch', 2],
      ['board.kicad_pcb', 1],
      ['my.kicad_sym', 1],
      ['docs', 1],
      ['readme.md', 1],
    ]);
    expect(isBackup('board.kicad_prl')).toBe(true);
  });
});

describe('tools', () => {
  it('launches editors for existing files and disables the rest', () => {
    const files = [f('b.kicad_pro'), f('b.kicad_sch'), f('lib.kicad_sym')];
    const tools = projectTools(resolveProject('user:/proj/b.kicad_pro', files), files);
    expect(tools.find((t) => t.id === 'sch')).toMatchObject({ appId: 'schematic', path: 'user:/proj/b.kicad_sch' });
    expect(tools.find((t) => t.id === 'sym')).toMatchObject({ appId: 'symbol-editor', path: 'user:/proj/lib.kicad_sym' });
    expect(tools.find((t) => t.id === 'pcb')).toMatchObject({ appId: 'pcb-editor' });
    expect(tools.find((t) => t.id === 'fp')).toMatchObject({ appId: 'footprint-editor' });
    expect(tools.find((t) => t.id === 'gerber')?.appId).toBeUndefined();
    expect(openerFor('sch')).toBe('schematic');
    expect(openerFor('other')).toBeUndefined();
  });
});

describe('recent projects', () => {
  it('keeps the newest first without duplicates, at most the file history size (default 9)', () => {
    let list: string[] = [];
    for (let i = 0; i < 12; i++) list = pushRecent(list, `user:/p${i}.kicad_pro`);
    list = pushRecent(list, 'user:/p5.kicad_pro');
    expect(list[0]).toBe('user:/p5.kicad_pro');
    expect(list).toHaveLength(9);
    expect(new Set(list).size).toBe(9);
    expect(pushRecent(list, 'user:/new.kicad_pro', 3)).toHaveLength(3);
    expect(pushRecent(list, 'user:/new.kicad_pro', 0)).toEqual([]);
    expect(parseRecent(JSON.stringify(list), 4)).toHaveLength(4);
  });

  it('ignores malformed storage', () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent('{bad')).toEqual([]);
    expect(parseRecent('[1, "user:/a.kicad_pro", "user:/x.txt"]')).toEqual(['user:/a.kicad_pro']);
  });
});
