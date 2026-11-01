import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  boundsOfPositions, clipPlane, closestPointOnSegment, distance, identity, invertAffine, isClipped, kicadModelMatrix, measure, multiply, niceGridStep,
  planeDistance, rotationAxisAngle, scaleTranslation, scaling, snapToTriangle, transformPoint, translation,
} from './math';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-9) => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i]! - b[i]!)).toBeLessThan(eps);
};

describe('matrices', () => {
  it('multiply applies the right operand first', () => {
    near(transformPoint(multiply(translation([1, 0, 0]), scaling([2, 2, 2])), [1, 1, 1]), [3, 2, 2]);
    near(multiply(identity(), translation([1, 2, 3])), translation([1, 2, 3]));
  });

  it('rotationAxisAngle matches three.js and handles a zero axis', () => {
    const ax = [1, 2, 3];
    const m = rotationAxisAngle(ax, 0.7);
    const t = new Matrix4().makeRotationAxis(new Vector3(...ax).normalize(), 0.7);
    near(m, t.elements);
    near(rotationAxisAngle([0, 0, 0], 1), identity());
  });

  it('invertAffine inverts and rejects singular matrices', () => {
    const m = multiply(translation([3, -2, 5]), multiply(rotationAxisAngle([0, 1, 0], 1), scaling([2, 3, 4])));
    near(multiply(m, invertAffine(m)!), identity(), 1e-9);
    expect(invertAffine(scaling([0, 1, 1]))).toBeNull();
  });

  it('scaleTranslation only scales the translation column', () => {
    const m = scaleTranslation(multiply(translation([1, 2, 3]), scaling([2, 2, 2])), 2.54);
    near(transformPoint(m, [0, 0, 0]), [2.54, 5.08, 7.62]);
    expect(m[0]).toBe(2);
  });
});

describe('kicadModelMatrix (KiCad semantics)', () => {
  it('identity by default', () => near(kicadModelMatrix(), identity()));

  it('offset is in mm and applied last', () => {
    near(transformPoint(kicadModelMatrix({ offset: [1, 2, 3], scale: [2, 2, 2] }), [1, 1, 1]), [3, 4, 5]);
  });

  it('rotations are negated angles (KiCad glRotate(-r)) in Z·Y·X order', () => {
    near(transformPoint(kicadModelMatrix({ rotation: [0, 0, 90] }), [1, 0, 0]), [0, -1, 0]);
    near(transformPoint(kicadModelMatrix({ rotation: [90, 0, 0] }), [0, 1, 0]), [0, 0, -1]);
    near(transformPoint(kicadModelMatrix({ rotation: [0, 90, 0] }), [1, 0, 0]), [0, 0, 1]);
    // X 先轉、Z 最後轉：x 軸向量繞 X 不動，再繞 Z(-90°)
    near(transformPoint(kicadModelMatrix({ rotation: [30, 0, 90] }), [1, 0, 0]), [0, -1, 0]);
    // 三軸合成與 three.js 的 Rz·Ry·Rx 比對
    const m = new Matrix4().makeRotationZ((-20 * Math.PI) / 180).multiply(new Matrix4().makeRotationY((-30 * Math.PI) / 180)).multiply(new Matrix4().makeRotationX((-40 * Math.PI) / 180));
    near(kicadModelMatrix({ rotation: [40, 30, 20] }), m.elements);
  });

  it('order is scale, rotate, then offset', () => {
    const m = kicadModelMatrix({ offset: [10, 0, 0], rotation: [0, 0, 90], scale: [2, 1, 1] });
    near(transformPoint(m, [1, 0, 0]), [10, -2, 0]);
    const expected = new Matrix4().makeTranslation(10, 0, 0).multiply(new Matrix4().makeRotationZ(-Math.PI / 2)).multiply(new Matrix4().makeScale(2, 1, 1));
    near(m, expected.elements);
  });
});

describe('clipping', () => {
  it('keeps the side with smaller coordinate by default', () => {
    const p = clipPlane('z', 2);
    expect(isClipped(p, [0, 0, 1])).toBe(false);
    expect(isClipped(p, [0, 0, 3])).toBe(true);
    expect(planeDistance(p, [0, 0, 2])).toBe(0);
  });
  it('flip keeps the larger side and other axes work', () => {
    const p = clipPlane('x', -1, true);
    expect(isClipped(p, [0, 5, 5])).toBe(false);
    expect(isClipped(p, [-2, 0, 0])).toBe(true);
    expect(isClipped(clipPlane('y', 0), [0, 1, 0])).toBe(true);
    expect(isClipped(null, [1, 1, 1])).toBe(false);
  });
});

describe('measure & snap', () => {
  it('distance and delta', () => {
    const m = measure([0, 0, 0], [3, 4, 12]);
    expect(m.distance).toBe(13);
    expect(m.delta).toEqual([3, 4, 12]);
    expect(distance([1, 1, 1], [1, 1, 1])).toBe(0);
  });

  it('closestPointOnSegment clamps and handles degenerate segments', () => {
    near(closestPointOnSegment([5, 1, 0], [0, 0, 0], [10, 0, 0]), [5, 0, 0]);
    near(closestPointOnSegment([-5, 1, 0], [0, 0, 0], [10, 0, 0]), [0, 0, 0]);
    near(closestPointOnSegment([20, 1, 0], [0, 0, 0], [10, 0, 0]), [10, 0, 0]);
    near(closestPointOnSegment([1, 1, 1], [2, 2, 2], [2, 2, 2]), [2, 2, 2]);
  });

  const tri: [[number, number, number], [number, number, number], [number, number, number]] = [[0, 0, 0], [10, 0, 0], [0, 10, 0]];
  const project = (p: readonly number[]): [number, number] => [p[0]! * 10, p[1]! * 10];

  it('snaps to vertices first, then edges, else stays on the surface', () => {
    expect(snapToTriangle([0.2, 0.1, 0], tri, project, 8)).toMatchObject({ kind: 'vertex', point: [0, 0, 0] });
    expect(snapToTriangle([5, 0.3, 0], tri, project, 8)).toMatchObject({ kind: 'edge', point: [5, 0, 0] });
    expect(snapToTriangle([3, 3, 0], tri, project, 8)).toMatchObject({ kind: 'surface', point: [3, 3, 0] });
    expect(snapToTriangle([0.2, 0.1, 0], tri, project, 0.5).kind).toBe('surface');
  });
});

describe('bounds & grid', () => {
  it('boundsOfPositions with and without a matrix', () => {
    const pos = Float32Array.of(0, 0, 0, 2, 4, 6);
    expect(boundsOfPositions(pos)).toEqual({ min: [0, 0, 0], max: [2, 4, 6] });
    expect(boundsOfPositions(pos, translation([1, 1, 1]))).toEqual({ min: [1, 1, 1], max: [3, 5, 7] });
    expect(boundsOfPositions(new Float32Array(0))).toBeNull();
  });
  it('niceGridStep returns powers of ten', () => {
    expect(niceGridStep(100)).toBe(10);
    expect(niceGridStep(5)).toBe(0.1);
    expect(niceGridStep(0)).toBe(1);
    expect(niceGridStep(NaN)).toBe(1);
  });
});
