import { describe, expect, it } from 'vitest';
import { FootprintDoc, parse, serialize } from '@webos/eda-core';
import { expandModelPath, g10, modelKind, readModels, writeModels } from './models';

const FP = `(footprint "X" (layer "F.Cu")
  (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu"))
  (embedded_fonts no)
  (model "\${KICAD10_3DMODEL_DIR}/R.3dshapes/R_0603.step" (hide yes) (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 -90)))
  (model "b.wrl" (opacity 0.5000) (offset (xyz 4.571999931 0 0)) (scale (xyz 0.3937 0.3937 0.3937)) (rotate (xyz 0 0 0)))
)`;

describe('3D model refs', () => {
  it('讀', () => {
    const m = readModels(parse(FP));
    expect(m[0]).toEqual({ path: '${KICAD10_3DMODEL_DIR}/R.3dshapes/R_0603.step', show: false, opacity: 1, offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, -90] });
    expect(m[1]!.opacity).toBe(0.5);
    expect(m[1]!.offset[0]).toBe(4.571999931);
  });
  it('寫回不變（與官方庫格式相同）', () => {
    const r = parse(FP);
    const before = serialize(r);
    writeModels(r, readModels(r));
    expect(serialize(r)).toBe(before);
  });
  it('寫：空路徑略過、hide 與 opacity 的位置', () => {
    const r = parse(FP);
    writeModels(r, [
      { path: 'a.step', show: true, opacity: 1, offset: [0.5, -0.25, 0.1], scale: [2, 1, 1], rotate: [90, 0, 0] },
      { path: '', show: true, opacity: 1, offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] },
      { path: 'c.wrl', show: false, opacity: 0.25, offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] },
    ]);
    const out = new FootprintDoc(r).serialize();
    expect(out).toContain('(model "a.step"\n\t\t(offset\n\t\t\t(xyz 0.5 -0.25 0.1)');
    expect(out).toContain('(model "c.wrl"\n\t\t(hide yes)\n\t\t(opacity 0.2500)');
    expect(r.children('model').length).toBe(2);
    expect(r.items.at(-1)).toBe(r.children('model')[1]);
  });
  it('-0 照寫（KiCad 改旋轉後的格式）', () => {
    const r = parse(FP);
    writeModels(r, [{ path: 'a.step', show: true, opacity: 1, offset: [0.5, 0, 0], scale: [1.1, 1, 1], rotate: [-90, -0, -0] }]);
    const out = new FootprintDoc(r).serialize();
    expect(out).toContain('(rotate\n\t\t\t(xyz -90 -0 -0)');
    // 讀回後 -0 仍是 -0，未改動時寫回不變
    const again = parse(out);
    expect(Object.is(readModels(again)[0]!.rotate[1], -0)).toBe(true);
    const before = serialize(again);
    writeModels(again, readModels(again));
    expect(serialize(again)).toBe(before);
  });
  it('變數與種類', () => {
    expect(expandModelPath('${KICAD8_3DMODEL_DIR}/x.step', { KICAD10_3DMODEL_DIR: 'kicad:/3dmodels' })).toBe('kicad:/3dmodels/x.step');
    expect(expandModelPath('${KIPRJMOD}/m.wrl', { KIPRJMOD: 'user:/p' })).toBe('user:/p/m.wrl');
    expect(modelKind('A.STP')).toBe('step');
    expect(modelKind('a.wrl')).toBe('wrl');
    expect(modelKind('a.igs')).toBeNull();
    expect(g10(4.5719999312345)).toBe(4.571999931);
  });
});
