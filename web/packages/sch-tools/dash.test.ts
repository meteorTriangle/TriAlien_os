// 線型 → 虛線樣式。期望值取自 KiCad 10.0.8 的 `kicad-cli sch export svg`（`stroke-dasharray`）：
// 預設線寬 0.1524 mm：dash 1.6764,0.6096；dot 0.03048,0.6096；線寬 0.5 mm：dash 5.5,2；dot 0.1,2。
import { describe, expect, it } from 'vitest';
import { SchematicDoc } from '@webos/eda-core';
import { buildScene, dashPattern, sceneToSvg } from './index';

const near = (a: number[], b: number[]): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, 4));
};

describe('dashPattern（kicad-cli SVG 實測）', () => {
  it('預設線寬', () => {
    near(dashPattern('dash', 0.1524), [1.6764, 0.6096]);
    near(dashPattern('dot', 0.1524), [0.03048, 0.6096]);
    near(dashPattern('dash_dot', 0.1524), [1.6764, 0.6096, 0.03048, 0.6096]);
    near(dashPattern('dash_dot_dot', 0.1524), [1.6764, 0.6096, 0.03048, 0.6096, 0.03048, 0.6096]);
  });
  it('0.5 mm 線寬成比例', () => {
    near(dashPattern('dash', 0.5), [5.5, 2]);
    near(dashPattern('dot', 0.5), [0.1, 2]);
    near(dashPattern('dash_dot_dot', 0.5), [5.5, 2, 0.1, 2, 0.1, 2]);
  });
  it('線寬小於預設線寬以預設線寬計', () => {
    near(dashPattern('dash', 0.05), [1.6764, 0.6096]);
  });
  it('SVG 輸出帶同樣的 stroke-dasharray', () => {
    const doc = SchematicDoc.parse(`(kicad_sch (version 20260306) (generator "eeschema") (uuid "11111111-2222-4333-8444-555555555555") (paper "A4") (lib_symbols)
      (polyline (pts (xy 20 20) (xy 100 20)) (stroke (width 0) (type dash)) (uuid "22222222-2222-4333-8444-555555555555"))
      (sheet_instances (path "/" (page "1"))))`);
    const svg = sceneToSvg(buildScene(doc));
    expect(svg).toContain('stroke-dasharray="1.6764 0.6096"');
  });
});
