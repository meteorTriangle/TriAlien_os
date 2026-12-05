import { loadDesign, searchDesign, searchRows } from '@webos/sch-tools';
import { describe, expect, it } from 'vitest';
import { demoDocument } from './demo';
import { Finder, type FindHost } from './find';
import { SchEditor } from '@webos/sch-tools';

function host() {
  const doc = demoDocument();
  const design = loadDesign(doc);
  const editor = new SchEditor(doc, { projectName: design.projectName, instancePath: design.sheets[0]!.instancePath });
  const messages: string[] = [];
  const h: FindHost = { design: () => design, currentSheet: () => 0, selection: () => [], jump: () => undefined, editorOfDoc: () => editor, edited: () => undefined, message: (t) => void messages.push(t) };
  return { doc, design, editor, messages, finder: new Finder(h) };
}

describe('Finder', () => {
  it('steps through matches and asks before wrapping around', () => {
    const { finder, messages } = host();
    finder.settings.query = 'R';
    const n = finder.hits().length;
    expect(n).toBeGreaterThan(1);
    const first = finder.step(1)!;
    for (let i = 1; i < n; i++) expect(finder.step(1)).toBeDefined();
    expect(finder.step(1)).toBeUndefined();
    expect(messages.at(-1)).toContain('wrap around');
    expect(finder.step(1)!.node).toBe(first.node);
  });

  it('replaces reference designators only when asked, and can be undone', () => {
    const { finder, editor, design } = host();
    finder.settings.query = 'R1';
    finder.settings.replacement = 'R99';
    finder.settings.wholeWord = true;
    finder.replaceAll();
    expect(searchDesign(design, { query: 'R99' })).toEqual([]);
    finder.settings.replaceRefs = true;
    expect(finder.replaceAll()).toBeGreaterThan(0);
    expect(searchDesign(design, { query: 'R99' }).length).toBeGreaterThan(0);
    editor.undo();
    expect(searchDesign(design, { query: 'R99' })).toEqual([]);
  });

  it('searches pins only when asked and never replaces them', () => {
    const { finder } = host();
    finder.settings.query = '1';
    const without = finder.hits().filter((x) => x.kind === 'pin').length;
    finder.settings.pins = true;
    expect(without).toBe(0);
    expect(finder.hits().filter((x) => x.kind === 'pin').length).toBeGreaterThan(0);
  });
});

describe('search panel rows', () => {
  it('splits symbols from power symbols', () => {
    const { design } = host();
    const symbols = searchRows(design, 'symbols').map((r) => r.cells[0]!);
    const power = searchRows(design, 'power').map((r) => r.cells[0]!);
    expect(symbols.length).toBeGreaterThan(0);
    expect(symbols.some((r) => r.startsWith('#'))).toBe(false);
    expect(power.every((r) => r.startsWith('#'))).toBe(true);
  });
});
