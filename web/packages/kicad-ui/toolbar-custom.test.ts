import { describe, expect, it } from 'vitest';
import { addToolbarItem, moveToolbarItem, parseCustomToolbar, removeToolbarItem, serializeCustomToolbar } from './toolbar-custom';
import type { ToolbarItem } from './toolbar-data';

describe('toolbar-custom', () => {
  const base: ToolbarItem[] = [
    { type: 'TOOL', name: 'common.Control.new' },
    { type: 'SEPARATOR' },
    { type: 'TOOL', name: 'common.Control.open' },
  ];

  it('adds, moves, removes, and round-trips toolbar items', () => {
    const added = addToolbarItem(base, { type: 'TOOL', name: 'common.Control.save' }, 1);
    expect(added.length).toBe(4);
    const moved = moveToolbarItem(added, 1, 3);
    expect(moved[3]).toEqual({ type: 'TOOL', name: 'common.Control.save' });
    const removed = removeToolbarItem(moved, 1);
    expect(removed.length).toBe(3);
    const rt = parseCustomToolbar(serializeCustomToolbar(removed), base);
    expect(rt).toEqual(removed);
  });
});
