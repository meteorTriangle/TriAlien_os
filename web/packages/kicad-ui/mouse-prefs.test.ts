import { describe, expect, it } from 'vitest';
import { MOUSE_DEFAULTS, TRACKPAD_SCROLL, autoPanDelta, canDragItem, normalizeMousePrefs, wheelAction } from './mouse-prefs';

const wheel = (deltaY: number, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean; deltaX: number }> = {}) => ({ deltaX: 0, deltaY, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

describe('mouse and touchpad preferences', () => {
  it('uses the KiCad mouse defaults for the wheel', () => {
    expect(wheelAction(MOUSE_DEFAULTS, wheel(-100), false)).toEqual({ zoom: 1.15 });
    expect(wheelAction(MOUSE_DEFAULTS, wheel(100, { shiftKey: true }), false)).toEqual({ pan: { x: 0, y: -100 } });
    expect(wheelAction(MOUSE_DEFAULTS, wheel(100, { ctrlKey: true }), true)).toEqual({ pan: { x: -100, y: 0 } });
  });

  it('treats a touchpad pinch as zoom and two-finger swipes as pan', () => {
    const pinch = wheelAction(MOUSE_DEFAULTS, wheel(-10, { ctrlKey: true }), false) as { zoom: number };
    expect(pinch.zoom).toBeGreaterThan(1);
    expect(wheelAction(MOUSE_DEFAULTS, wheel(1, { deltaX: 30 }), false)).toEqual({ pan: { x: -30, y: 0 } });
    const trackpad = { ...MOUSE_DEFAULTS, ...TRACKPAD_SCROLL };
    expect(wheelAction(trackpad, wheel(40), false)).toEqual({ pan: { x: 0, y: -40 } });
  });

  it('honours reverse zoom and drag choices', () => {
    expect(wheelAction({ ...MOUSE_DEFAULTS, reverseZoom: true }, wheel(-100), false)).toEqual({ zoom: 1 / 1.15 });
    expect(canDragItem(MOUSE_DEFAULTS, false)).toBe(false);
    expect(canDragItem(MOUSE_DEFAULTS, true)).toBe(true);
    expect(canDragItem({ ...MOUSE_DEFAULTS, leftDrag: 'any' }, false)).toBe(true);
    expect(canDragItem({ ...MOUSE_DEFAULTS, leftDrag: 'select' }, true)).toBe(false);
  });

  it('auto-pans only near the edges and validates stored data', () => {
    const on = { ...MOUSE_DEFAULTS, autoPan: true };
    expect(autoPanDelta(on, { x: 5, y: 300 }, { w: 800, h: 600 })).toEqual({ x: 10, y: 0 });
    expect(autoPanDelta(MOUSE_DEFAULTS, { x: 5, y: 300 }, { w: 800, h: 600 })).toEqual({ x: 0, y: 0 });
    expect(normalizeMousePrefs({ leftDrag: 'bogus', zoomSpeed: 99, autoPan: 'yes' })).toMatchObject({ leftDrag: 'selected', zoomSpeed: 10, autoPan: false });
  });
});
