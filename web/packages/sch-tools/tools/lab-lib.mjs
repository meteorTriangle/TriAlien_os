import { buildSymbol, symPin, symRect } from '@webos/eda-core';

export function lib(type1, type2) {
  return buildSymbol({
    name: `T_${type1}_${type2}`,
    reference: 'U',
    value: `T_${type1}_${type2}`,
    units: [
      { unit: 1, bodyStyle: 1, graphics: [symRect({ x: -5.08, y: 2.54 }, { x: 5.08, y: -2.54 })], pins: [symPin({ number: '1', name: 'A', type: type1, at: { x: -7.62, y: 0 }, angle: 0 }), symPin({ number: '2', name: 'B', type: type2, at: { x: 7.62, y: 0 }, angle: 180 })] },
    ],
  });
}

export const power = (name, type = 'power_in') =>
  buildSymbol({ name, reference: '#PWR', value: name, power: 'global', units: [{ unit: 1, bodyStyle: 1, pins: [symPin({ number: '1', name, type, at: { x: 0, y: 0 }, angle: 90, length: 0, hidden: true })] }] });

export const multi = () =>
  buildSymbol({
    name: 'M2',
    reference: 'U',
    value: 'M2',
    units: [
      { unit: 1, bodyStyle: 1, graphics: [symRect({ x: -5.08, y: 2.54 }, { x: 5.08, y: -2.54 })], pins: [symPin({ number: '1', name: 'A', type: 'passive', at: { x: -7.62, y: 0 }, angle: 0 })] },
      { unit: 2, bodyStyle: 1, graphics: [symRect({ x: -5.08, y: 2.54 }, { x: 5.08, y: -2.54 })], pins: [symPin({ number: '2', name: 'B', type: 'passive', at: { x: 7.62, y: 0 }, angle: 180 })] },
    ],
  });

export const L = {
  /** 放兩腳符號（腳 1 在左 -7.62，腳 2 在右 +7.62），回傳兩個腳位座標。 */
  part(sch, type1, type2, at, ref, extra = {}) {
    sch.addSymbol({ libId: `Lab:T_${type1}_${type2}`, libSymbol: lib(type1, type2), at, reference: ref, value: extra.value ?? 'v', project: 'lab', angle: extra.angle, path: extra.path });
    return { p1: { x: at.x - 7.62, y: at.y }, p2: { x: at.x + 7.62, y: at.y } };
  },
  power(sch, name, at, ref, type = 'power_in', angle = 0) {
    sch.addSymbol({ libId: `Lab:${name}`, libSymbol: power(name, type), at, reference: ref, value: name, project: 'lab', angle });
    return at;
  },
  multi(sch, at, ref, unit, extra = {}) {
    sch.addSymbol({ libId: 'Lab:M2', libSymbol: multi(), at, reference: ref, value: extra.value ?? 'm', footprint: extra.footprint, project: 'lab', unit });
  },
};
