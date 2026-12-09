import { describe, expect, it } from 'vitest';
import { DEFAULT_USER_LAYERS, normalizeUserLayers, userLayerIds, userLayerName } from './user-layers';

// KiCad 10.0.8 Preferences › Footprint Editor › User Layer Names（fp-layernames.txt、rec-pcb51 row9）：User layers 預設 4、表格是空的。
describe('User Layer Names', () => {
  it('defaults to four user layers and no names', () => {
    expect(normalizeUserLayers(undefined)).toEqual(DEFAULT_USER_LAYERS);
    expect(DEFAULT_USER_LAYERS).toEqual({ count: 4, names: [] });
    expect(userLayerIds(DEFAULT_USER_LAYERS)).toEqual(['User.1', 'User.2', 'User.3', 'User.4']);
  });

  it('keeps the count within 0–9 and only User.1–User.9 rows', () => {
    expect(normalizeUserLayers({ count: 0 }).count).toBe(0);
    expect(normalizeUserLayers({ count: 9 }).count).toBe(9);
    expect(normalizeUserLayers({ count: 10 }).count).toBe(4);
    expect(normalizeUserLayers({ count: 2.5 }).count).toBe(4);
    expect(normalizeUserLayers({ names: [{ layer: 'User.2', name: 'Keepout' }, { layer: 'F.Cu', name: 'x' }, { layer: 'User.12', name: 'y' }, 5] }).names).toEqual([{ layer: 'User.2', name: 'Keepout' }]);
  });

  it('names a layer by its last non-empty row', () => {
    const p = normalizeUserLayers({ count: 4, names: [{ layer: 'User.1', name: 'A' }, { layer: 'User.1', name: ' B ' }, { layer: 'User.3', name: '' }] });
    expect(userLayerName(p, 'User.1')).toBe('B');
    expect(userLayerName(p, 'User.3')).toBeUndefined();
    expect(userLayerName(p, 'User.2')).toBeUndefined();
  });
});

describe('userLayersStore', () => {
  it('can be requested twice for the same settings', async () => {
    const { MemoryStorage, Settings } = await import('@webos/settings');
    const { userLayersStore } = await import('./user-layers');
    const s = new Settings({ storage: new MemoryStorage(), storageKey: 's' });
    userLayersStore(s).set({ count: 2, names: [{ layer: 'User.1', name: 'K' }] });
    expect(userLayersStore(s).get()).toEqual({ count: 2, names: [{ layer: 'User.1', name: 'K' }] });
  });
});
