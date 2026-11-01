import { describe, expect, it } from 'vitest';
import {
  IDENTITY, applyT, applyTVec, arcBBox, arcContainsAngle, arcFromCenter, arcGeometry, arcLength, arcToPolyline, bboxAdd, bboxCenter, bboxContains, bboxEmpty, bboxInflate, bboxIntersects, bboxIsEmpty, bboxOfPoints,
  bboxSize, bboxUnion, capsulePolygon, circlePolygon, compose, invertT, isConvex, mirrorXT, mirrorYT, ovalPolygon, padBBox, padContainsPoint, padOutline, pointArcDistance, pointInPolygon, pointPolygonDistance,
  pointSegmentDistance, polygonArea, polygonBBox, polygonCentroid, polygonDistance, polygonPerimeter, polygonSignedArea, polygonsOverlap, rectPolygon, rotateT, roundRectPolygon, scaleT, segmentPolygonDistance,
  segmentSegmentDistance, segmentsIntersect, transformAngle, translateT, v2, vAdd, vAngle, vCross, vDist, vDot, vEq, vLen, vLerp, vRotate, vScale, vSub, type PadGeometry,
} from './index';
import { MM_PER_MIL, inchToMm, mmToInch, mmToMil, milToMm, normAngle, round6, snap } from '../units';
import { NIL_UUID, isUuid, newUuid } from '../uuid';

const close = (a: number, b: number, e = 1e-9): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(e);

describe('units and uuid', () => {
  it('conversions and rounding', () => {
    close(mmToMil(25.4), 1000);
    close(milToMm(1000), 25.4);
    close(mmToInch(inchToMm(2)), 2);
    close(MM_PER_MIL, 0.0254);
    expect(round6(0.1 + 0.2)).toBe(0.3);
    expect(Object.is(round6(-1e-9), 0)).toBe(true);
    expect(snap(1.30, 1.27)).toBe(1.27);
    expect(normAngle(-90)).toBe(270);
    expect(normAngle(450)).toBe(90);
  });
  it('uuid v4', () => {
    const a = newUuid();
    expect(isUuid(a)).toBe(true);
    expect(a[14]).toBe('4');
    expect(newUuid()).not.toBe(a);
    expect(isUuid('nope')).toBe(false);
    expect(isUuid(NIL_UUID)).toBe(true);
  });
  it('uuid fallback without crypto.randomUUID', () => {
    const g = globalThis as { crypto?: unknown };
    const saved = g.crypto;
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      expect(isUuid(newUuid())).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true });
    }
  });
});

describe('vec', () => {
  it('basic algebra', () => {
    expect(vAdd(v2(1, 2), v2(3, 4))).toEqual({ x: 4, y: 6 });
    expect(vSub(v2(1, 2), v2(3, 4))).toEqual({ x: -2, y: -2 });
    expect(vScale(v2(1, 2), 3)).toEqual({ x: 3, y: 6 });
    expect(vDot(v2(1, 2), v2(3, 4))).toBe(11);
    expect(vCross(v2(1, 0), v2(0, 1))).toBe(1);
    expect(vLen(v2(3, 4))).toBe(5);
    expect(vDist(v2(0, 0), v2(3, 4))).toBe(5);
    expect(vLerp(v2(0, 0), v2(10, 20), 0.5)).toEqual({ x: 5, y: 10 });
    expect(vEq(v2(1, 1), v2(1 + 1e-9, 1))).toBe(true);
    expect(vEq(v2(1, 1), v2(1.1, 1))).toBe(false);
  });
  it('rotation follows KiCad (y down, positive = counter-clockwise on screen)', () => {
    expect(vRotate(v2(1, 0), 90)).toEqual({ x: 0, y: -1 });
    expect(vRotate(v2(1, 0), 180)).toEqual({ x: -1, y: 0 });
    expect(vRotate(v2(1, 0), 270)).toEqual({ x: 0, y: 1 });
    expect(vRotate(v2(2, 1), 0)).toEqual({ x: 2, y: 1 });
    const r = vRotate(v2(2, 1), 45, v2(1, 1));
    close(r.x, 1 + Math.SQRT1_2);
    close(r.y, 1 - Math.SQRT1_2);
    close(vAngle(v2(0, -1)), 90);
  });
});

describe('transform', () => {
  it('compose/apply/invert', () => {
    const t = compose(translateT(10, 5), rotateT(90));
    expect(applyT(t, v2(1, 0))).toEqual({ x: 10, y: 4 });
    expect(applyTVec(t, v2(1, 0))).toEqual({ x: 0, y: -1 });
    const inv = invertT(t);
    const p = applyT(inv, applyT(t, v2(3, 7)));
    close(p.x, 3);
    close(p.y, 7);
    expect(applyT(IDENTITY, v2(1, 2))).toEqual({ x: 1, y: 2 });
    expect(applyT(scaleT(2, -1), v2(1, 2))).toEqual({ x: 2, y: -2 });
    expect(applyT(mirrorXT(5), v2(7, 1))).toEqual({ x: 3, y: 1 });
    expect(applyT(mirrorYT(5), v2(7, 1))).toEqual({ x: 7, y: 9 });
    close(transformAngle(rotateT(90), 0), 90);
    close(transformAngle(mirrorXT(), 0), 180);
  });
});

describe('bbox', () => {
  it('construction, union and queries', () => {
    const e = bboxEmpty();
    expect(bboxIsEmpty(e)).toBe(true);
    const b = bboxOfPoints([v2(1, 2), v2(-1, 5)]);
    expect(b).toEqual({ minX: -1, minY: 2, maxX: 1, maxY: 5 });
    bboxAdd(b, v2(10, 0));
    expect(b.maxX).toBe(10);
    expect(bboxUnion(b, { minX: -5, minY: -5, maxX: 0, maxY: 0 })).toEqual({ minX: -5, minY: -5, maxX: 10, maxY: 5 });
    expect(bboxInflate(b, 1).minX).toBe(-2);
    expect(bboxContains(b, v2(0, 3))).toBe(true);
    expect(bboxContains(b, v2(20, 3))).toBe(false);
    expect(bboxIntersects(b, { minX: 9, minY: 0, maxX: 20, maxY: 1 })).toBe(true);
    expect(bboxIntersects(b, { minX: 11, minY: 0, maxX: 20, maxY: 1 })).toBe(false);
    expect(bboxCenter(b)).toEqual({ x: 4.5, y: 2.5 });
    expect(bboxSize(b)).toEqual({ x: 11, y: 5 });
  });
});

describe('arc', () => {
  const quarter = { start: v2(1, 0), mid: v2(Math.SQRT1_2, -Math.SQRT1_2), end: v2(0, -1) };
  it('three-point arc geometry', () => {
    const g = arcGeometry(quarter);
    close(g.radius, 1);
    close(g.center.x, 0);
    close(g.center.y, 0);
    close(g.sweep, 90);
    expect(g.degenerate).toBe(false);
    close(arcLength(quarter), Math.PI / 2);
    expect(arcGeometry({ start: v2(0, 0), mid: v2(1, 1), end: v2(2, 2) }).degenerate).toBe(true);
    close(arcLength({ start: v2(0, 0), mid: v2(1, 1), end: v2(2, 2) }), Math.hypot(2, 2));
  });
  it('arcFromCenter and containment and bbox', () => {
    const a = arcFromCenter(v2(0, 0), v2(1, 0), 90);
    close(a.end.x, 0);
    close(a.end.y, -1);
    const g = arcGeometry(quarter);
    expect(arcContainsAngle(g, 45)).toBe(true);
    expect(arcContainsAngle(g, 180)).toBe(false);
    const bb = arcBBox(quarter);
    close(bb.minX, 0);
    close(bb.maxX, 1);
    close(bb.minY, -1);
    close(bb.maxY, 0);
    const half = { start: v2(1, 0), mid: v2(0, -1), end: v2(-1, 0) };
    close(arcBBox(half).minY, -1);
  });
  it('polyline approximation and distance', () => {
    const pl = arcToPolyline(quarter, 0.001);
    expect(pl.length).toBeGreaterThan(4);
    expect(pl[0]).toEqual(quarter.start);
    for (const p of pl) close(Math.hypot(p.x, p.y), 1, 1e-6);
    expect(arcToPolyline({ start: v2(0, 0), mid: v2(1, 1), end: v2(2, 2) }).length).toBe(2);
    close(pointArcDistance(v2(2, 0), quarter), 1);
    close(pointArcDistance(v2(-1, 0), quarter), Math.hypot(0 - -1, -1 - 0) > 0 ? Math.min(Math.hypot(-1 - 1, 0), Math.hypot(-1, 1)) : 0);
  });
});

describe('polygon', () => {
  const sq = rectPolygon(v2(0, 0), 2, 2);
  it('area, centroid, bbox, perimeter, convexity', () => {
    close(polygonArea(sq), 4);
    close(Math.abs(polygonSignedArea(sq)), 4);
    expect(polygonCentroid(sq)).toEqual({ x: 0, y: 0 });
    expect(polygonBBox(sq)).toEqual({ minX: -1, minY: -1, maxX: 1, maxY: 1 });
    close(polygonPerimeter(sq), 8);
    expect(isConvex(sq)).toBe(true);
    expect(isConvex([v2(0, 0), v2(4, 0), v2(1, 1), v2(0, 4)])).toBe(false);
  });
  it('containment and distances', () => {
    expect(pointInPolygon(v2(0, 0), sq)).toBe(true);
    expect(pointInPolygon(v2(2, 0), sq)).toBe(false);
    close(pointSegmentDistance(v2(0, 1), v2(-1, 0), v2(1, 0)), 1);
    close(pointSegmentDistance(v2(5, 0), v2(0, 0), v2(0, 0)), 5);
    expect(segmentsIntersect(v2(0, 0), v2(2, 2), v2(0, 2), v2(2, 0))).toBe(true);
    expect(segmentsIntersect(v2(0, 0), v2(1, 0), v2(2, 0), v2(3, 0))).toBe(false);
    expect(segmentsIntersect(v2(0, 0), v2(2, 0), v2(1, 0), v2(3, 0))).toBe(true);
    close(segmentSegmentDistance(v2(0, 0), v2(1, 0), v2(0, 2), v2(1, 2)), 2);
    close(pointPolygonDistance(v2(3, 0), sq), 2);
    close(pointPolygonDistance(v2(0, 0), sq), 0);
    expect(pointPolygonDistance(v2(0, 0), [])).toBe(Infinity);
    close(segmentPolygonDistance(v2(2, -3), v2(2, 3), sq), 1);
    close(segmentPolygonDistance(v2(-5, 0), v2(5, 0), sq), 0);
    close(polygonDistance(sq, rectPolygon(v2(5, 0), 2, 2)), 3);
    close(polygonDistance(sq, rectPolygon(v2(0.5, 0), 0.5, 0.5)), 0);
    expect(polygonsOverlap(sq, rectPolygon(v2(1.5, 0), 2, 2))).toBe(true);
    expect(polygonsOverlap(sq, rectPolygon(v2(4, 0), 2, 2))).toBe(false);
    expect(polygonsOverlap(sq, rectPolygon(v2(4, 0), 2, 2), 2)).toBe(true);
  });
  it('shape generators', () => {
    close(polygonArea(rectPolygon(v2(0, 0), 4, 2, 90)), 8);
    const bb = polygonBBox(rectPolygon(v2(0, 0), 4, 2, 90));
    close(bb.maxX, 1);
    close(bb.maxY, 2);
    expect(Math.abs(polygonArea(circlePolygon(v2(0, 0), 1, 64)) - Math.PI)).toBeLessThan(0.01);
    expect(polygonArea(capsulePolygon(v2(0, 0), v2(2, 0), 1))).toBeGreaterThan(1.9);
    expect(polygonArea(roundRectPolygon(v2(0, 0), 2, 2, 0.5))).toBeLessThan(4);
    expect(polygonArea(ovalPolygon(v2(0, 0), 4, 2))).toBeGreaterThan(5);
    expect(pointInPolygon(v2(0, 0), ovalPolygon(v2(0, 0), 4, 2, 90))).toBe(true);
  });
});

describe('pad geometry', () => {
  const base: PadGeometry = { at: v2(10, 5), rotation: 0, shape: 'rect', size: v2(2, 1) };
  it('outline, bbox, containment for each shape', () => {
    expect(padBBox(base)).toEqual({ minX: 9, minY: 4.5, maxX: 11, maxY: 5.5 });
    expect(padBBox({ ...base, rotation: 90 }).maxY).toBeCloseTo(6, 6);
    for (const shape of ['circle', 'oval', 'roundrect', 'trapezoid'] as const) {
      const g: PadGeometry = { ...base, shape, rectDelta: v2(0.2, 0) };
      expect(padOutline(g).length).toBe(1);
      expect(padContainsPoint(g, v2(10, 5))).toBe(true);
      expect(padContainsPoint(g, v2(20, 5))).toBe(false);
    }
    expect(padContainsPoint(base, v2(11.4, 5), 0.5)).toBe(true);
    expect(padContainsPoint(base, v2(11.4, 5))).toBe(false);
  });
  it('custom pads union anchor and primitives', () => {
    const g: PadGeometry = {
      ...base,
      shape: 'custom',
      anchor: 'rect',
      size: v2(1, 1),
      primitives: [
        { kind: 'poly', pts: [v2(0, 0), v2(3, 0), v2(3, 1)], width: 0, filled: true },
        { kind: 'line', start: v2(0, 0), end: v2(0, 3), width: 0.2 },
        { kind: 'rect', start: v2(0, 0), end: v2(1, 1), width: 0, filled: true },
        { kind: 'circle', center: v2(0, 0), end: v2(1, 0), width: 0.1, filled: false },
        { kind: 'arc', arc: { start: v2(1, 0), mid: v2(0.7, -0.7), end: v2(0, -1) }, width: 0.1 },
      ],
    };
    expect(padOutline(g).length).toBeGreaterThanOrEqual(6);
    expect(padBBox(g).maxX).toBeGreaterThan(12.9);
    expect(padContainsPoint(g, v2(12, 5.2))).toBe(true);
    expect(padOutline({ ...g, anchor: 'circle' }).length).toBeGreaterThanOrEqual(6);
  });
});
