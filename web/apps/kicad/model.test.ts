import { describe, expect, it } from 'vitest';
import type { FileInfo } from '../../src/api';
import { SchematicDoc, newUuid } from '@webos/eda-core';
import { KIND_LABELS, defaultOutputDir, discoverHierarchy, docType, exportTargets, findProject, jobText, parseExportResult, resolverFor, viewSources, violationsText } from './model';

const f = (name: string, is_dir = false): FileInfo => ({ name, path: `user:/p/${name}`, size: 1, mod_time: '', is_dir });

describe('docType', () => {
  it('recognises KiCad files case-insensitively', () => {
    expect(docType('user:/a/b.kicad_sch')).toBe('sch');
    expect(docType('user:/a/B.KICAD_PCB')).toBe('pcb');
    expect(docType('user:/a/b.kicad_pro')).toBe('pro');
    expect(docType('user:/a/b.txt')).toBeNull();
    expect(docType('user:/a/.kicad_sch')).toBeNull();
  });
});

describe('findProject', () => {
  const dir = [f('board.kicad_pro'), f('board.kicad_sch'), f('board.kicad_pcb'), f('other.kicad_sch'), f('notes.txt')];
  it('collects the files that share the stem', () => {
    const p = findProject('user:/p/board.kicad_sch', dir);
    expect(p).toMatchObject({ dir: 'user:/p', stem: 'board', sch: 'user:/p/board.kicad_sch', pcb: 'user:/p/board.kicad_pcb', pro: 'user:/p/board.kicad_pro' });
  });
  it('always includes the opened file even if the listing is stale', () => {
    const p = findProject('user:/p/new.kicad_pcb', dir);
    expect(p.pcb).toBe('user:/p/new.kicad_pcb');
    expect(p.sch).toBeUndefined();
  });
  it('ignores directories that look like project files', () => {
    expect(findProject('user:/p/x.kicad_sch', [f('x.kicad_pcb', true)]).pcb).toBeUndefined();
  });
});

describe('viewSources / exportTargets', () => {
  const p = findProject('user:/p/board.kicad_pro', [f('board.kicad_pro'), f('board.kicad_sch'), f('board.kicad_pcb')]);
  it('loads the whole project for a .kicad_pro, a single file otherwise', () => {
    expect(viewSources('user:/p/board.kicad_pro', p)).toEqual(['board.kicad_pro', 'board.kicad_sch', 'board.kicad_pcb']);
    expect(viewSources('user:/p/board.kicad_sch', p)).toEqual(['board.kicad_sch']);
  });
  it('preserves nested hierarchy source paths', () => {
    p.schematics = ['user:/p/board.kicad_sch', 'user:/p/sheets/power.kicad_sch'];
    expect(viewSources('user:/p/board.kicad_pro', p)).toEqual(['board.kicad_pro', 'board.kicad_sch', 'sheets/power.kicad_sch', 'board.kicad_pcb']);
  });
  it('exports schematics and boards only', () => {
    expect(exportTargets(p)).toEqual([
      { path: 'user:/p/board.kicad_sch', type: 'sch' },
      { path: 'user:/p/board.kicad_pcb', type: 'pcb' },
    ]);
    expect(exportTargets(findProject('user:/p/a.kicad_pro', []))).toEqual([]);
  });

  describe('discoverHierarchy', () => {
    it('loads all reachable child sheets recursively and only once', async () => {
      const root = SchematicDoc.create({ uuid: newUuid() });
      const child = SchematicDoc.create({ uuid: newUuid() });
      root.addSheet({ at: { x: 10, y: 10 }, size: { x: 20, y: 10 }, name: 'Power', file: 'sheets/power.kicad_sch' });
      child.addSheet({ at: { x: 10, y: 10 }, size: { x: 20, y: 10 }, name: 'Common', file: 'common.kicad_sch' });
      const files = new Map([
        ['user:/p/board.kicad_sch', root.serialize()],
        ['user:/p/sheets/power.kicad_sch', child.serialize()],
      ]);
      const result = await discoverHierarchy('user:/p/board.kicad_sch', async (path) => {
        const text = files.get(path);
        if (text === undefined) throw new Error('ENOENT');
        return text;
      });
      expect(result.schematics).toEqual(['user:/p/board.kicad_sch', 'user:/p/sheets/power.kicad_sch']);
      expect(result.missing).toContain('user:/p/common.kicad_sch');
    });

    it('reports missing child sheets without aborting the project', async () => {
      const root = SchematicDoc.create({ uuid: newUuid() });
      root.addSheet({ at: { x: 10, y: 10 }, size: { x: 20, y: 10 }, name: 'Missing', file: 'missing.kicad_sch' });
      const result = await discoverHierarchy('user:/p/root.kicad_sch', async (path) => {
        if (path !== 'user:/p/root.kicad_sch') throw new Error('ENOENT');
        return root.serialize();
      });
      expect(result).toEqual({
        schematics: ['user:/p/root.kicad_sch'],
        missing: ['user:/p/missing.kicad_sch'],
      });
    });
  });
});

describe('export kinds', () => {
  it('match the kinds eda-service accepts', () => {
    expect(KIND_LABELS.sch.map((k) => k.kind)).toEqual(['all', 'pdf', 'svg', 'bom', 'netlist', 'erc']);
    expect(KIND_LABELS.pcb.map((k) => k.kind)).toEqual(['all', 'gerber', 'pdf', 'svg', 'drc']);
  });
  it('defaults the output directory like the server', () => {
    expect(defaultOutputDir('user:/proj/board.kicad_sch')).toBe('user:/proj/board-export');
    expect(defaultOutputDir('user:/b.kicad_pcb')).toBe('user:/b-export');
  });
});

describe('resolverFor', () => {
  const resolve = resolverFor('user:/my proj');
  it('maps file names to path-style URLs whose last segment is the name', () => {
    expect(resolve('a b.kicad_sch').pathname).toBe('/api/fs/files/user/my%20proj/a%20b.kicad_sch');
    expect(resolve('sub/child.kicad_sch').pathname).toBe('/api/fs/files/user/my%20proj/sub/child.kicad_sch');
  });
  it('refuses names that try to leave the project folder', () => {
    for (const bad of ['../x.kicad_sch', 'a/../../x', 'a\\b', '']) expect(() => resolve(bad)).toThrow();
  });
});

describe('parseExportResult', () => {
  it('parses a well-formed result', () => {
    expect(parseExportResult({ outputs: [{ path: 'user:/a.pdf', size: 3 }], violations: 2 })).toEqual({ outputs: [{ path: 'user:/a.pdf', size: 3 }], violations: 2 });
    expect(parseExportResult({ outputs: [] })).toEqual({ outputs: [], violations: -1 });
  });
  it('rejects anything else', () => {
    for (const bad of [null, 'x', {}, { outputs: 'x' }, { outputs: [null] }, { outputs: [{ path: 1, size: 1 }] }, { outputs: [{ path: 'a', size: '1' }] }]) {
      expect(parseExportResult(bad)).toBeNull();
    }
  });
});

describe('texts', () => {
  it('describes every job state', () => {
    expect(jobText({ state: 'queued', progress: 0 })).toBe('排隊中…');
    expect(jobText({ state: 'running', progress: 0.456, message: 'pdf' })).toBe('46%　pdf');
    expect(jobText({ state: 'running', progress: 7 })).toBe('100%');
    expect(jobText({ state: 'succeeded', progress: 1 })).toBe('匯出完成');
    expect(jobText({ state: 'canceled', progress: 0.2 })).toBe('已取消');
    expect(jobText({ state: 'failed', progress: 0.2, error: 'bad file' })).toBe('匯出失敗：bad file');
    expect(jobText({ state: 'failed', progress: 0 })).toContain('未知錯誤');
  });
  it('summarises violations', () => {
    expect(violationsText({ outputs: [], violations: -1 })).toBe('');
    expect(violationsText({ outputs: [], violations: 0 })).toContain('沒有違規');
    expect(violationsText({ outputs: [], violations: 4 })).toContain('4 項');
  });
});
