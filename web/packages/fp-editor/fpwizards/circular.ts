// Circular Pad Array 精靈。規則由 KiCad 10.0.8 的輸出整理：
// 第 i 個焊盤在角度 θ = angle + i·360/n（逆時針編號時整組取負），位置 (r·sinθ, −r·cosθ)，r 為中心圓半徑；
// 「pad rotation」時焊盤轉 offset − θ，否則只轉 offset（皆正規化到 [0, 360)）。
// 外框：F.Fab 圓半徑 D/2、絲印 D/2 + 0.12、Courtyard 再加 margin；文字在 Courtyard 半徑 + 0.675。
import { type FootprintWizard, pf } from './framework';

const norm = (a: number): number => {
  const r = a % 360;
  return r < 0 ? r + 360 : r === 0 ? 0 : r;
};

export const circularPadArrayWizard: FootprintWizard = {
  name: 'Circular Pad Array',
  description: 'Circular array of pads',
  params: [
    { page: 'Pads', name: 'count', type: 'integer', value: '6', designator: 'n' },
    { page: 'Pads', name: 'center diameter', type: 'mm', value: '5', designator: 'r', hint: 'Centre distance between pads' },
    { page: 'Pads', name: 'diameter', type: 'mm', value: '1.5' },
    { page: 'Pads', name: 'drill', type: 'mm', value: '0.8' },
    { page: 'Pads', name: 'angle', type: 'degrees', value: '0', designator: 'a' },
    { page: 'Pads', name: 'rectangle', type: 'bool', value: '0' },
    { page: 'Pads', name: 'pad 1 rectangle', type: 'bool', value: '0' },
    { page: 'Pad rotation', name: 'pad rotation', type: 'bool', value: '0', designator: 'r' },
    { page: 'Pad rotation', name: 'pad angle offset', type: 'degrees', value: '0', designator: 'o' },
    { page: 'Numbering', name: 'initial', type: 'integer', value: '1' },
    { page: 'Numbering', name: 'clockwise', type: 'bool', value: '1' },
    { page: 'Outline', name: 'diameter', type: 'mm', value: '7', designator: 'D' },
    { page: 'Outline', name: 'margin', type: 'mm', value: '0.25' },
  ],
  check(p) {
    // count 的下限 KiCad 的輸出沒有涵蓋（只試過 1、3、5…12）；取 1，避免除以 0。
    if (!p.min('Pads', 'count', 1)) return;
    const n = p.int('Pads', 'count');
    const cd = p.mm('Pads', 'center diameter');
    const d = p.mm('Pads', 'diameter');
    p.max('Pads', 'diameter', pf((Math.PI * cd) / n), 'Pads overlap');
    p.min('Outline', 'diameter', pf(cd + d), 'Outline diameter is too small');
    p.min('Outline', 'margin', pf(0.2));
    p.min('Numbering', 'initial', 1);
  },
  value(p) {
    return `CPA_${p.int('Pads', 'count')}`;
  },
  build(p, b) {
    const n = p.int('Pads', 'count');
    const r = p.mm('Pads', 'center diameter') / 2;
    const d = p.mm('Pads', 'diameter');
    const drill = p.mm('Pads', 'drill');
    const a0 = p.num('Pads', 'angle');
    const allRect = p.bool('Pads', 'rectangle');
    const firstRect = p.bool('Pads', 'pad 1 rectangle');
    const rotate = p.bool('Pad rotation', 'pad rotation');
    const offset = p.num('Pad rotation', 'pad angle offset');
    const first = p.int('Numbering', 'initial');
    const cw = p.bool('Numbering', 'clockwise');
    const R = p.mm('Outline', 'diameter') / 2;
    const margin = p.mm('Outline', 'margin');

    const silk = R + 0.12;
    const crtyd = silk + margin;
    b.circle([0, 0], [0, silk], 'F.SilkS', 0.12);
    b.circle([0, 0], [0, crtyd], 'F.CrtYd', 0.05);
    b.circle([0, 0], [0, R], 'F.Fab', 0.1);
    b.text('user', '${REFERENCE}', [0, 0, 0], 'F.Fab', { size: [1, 1], thickness: null });
    b.reference.at = [0, -(crtyd + 0.675), 0];
    b.value.at = [0, crtyd + 0.675, 0];

    for (let i = 0; i < n; i++) {
      const deg = (cw ? 1 : -1) * (a0 + (i * 360) / n);
      const t = (deg * Math.PI) / 180;
      b.pad({
        number: String(first + i),
        type: 'thru_hole',
        shape: allRect || (firstRect && i === 0) ? 'rect' : 'oval',
        at: [r * Math.sin(t), -r * Math.cos(t)],
        angle: norm(rotate ? offset - deg : offset),
        size: [d, d],
        drill: drill > 0 ? drill : undefined,
        layers: ['*.Cu', '*.Mask'],
      });
    }
  },
};
