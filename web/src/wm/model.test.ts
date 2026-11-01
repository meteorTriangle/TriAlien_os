import { describe, expect, it } from 'vitest';
import { GRIP, MAX_WINDOWS, MIN_H, MIN_W, TITLE_H, WindowManager, parseLayout, type WMEvent } from './model';

const vp = { w: 1280, h: 720 };

function wm() {
  const m = new WindowManager(vp);
  const events: WMEvent[] = [];
  m.on((e) => events.push(e));
  return { m, events };
}

describe('WindowManager', () => {
  it('opens windows on top with focus and cascades positions', () => {
    const { m } = wm();
    const a = m.open('about', 'A');
    const b = m.open('about', 'B');
    expect(m.focused()).toBe(b.id);
    expect(m.list().map((w) => w.id)).toEqual([a.id, b.id]);
    expect(b.rect.x).toBeGreaterThan(a.rect.x);
    expect(b.rect.y).toBeGreaterThan(a.rect.y);
    expect(() => m.open('Bad App', 'x')).toThrow();
    expect(() => m.open('../x', 'x')).toThrow();
  });

  it('focus raises z-order and restores minimized windows', () => {
    const { m } = wm();
    const a = m.open('about', 'A');
    const b = m.open('about', 'B');
    m.focus(a.id);
    expect(m.list().map((w) => w.id)).toEqual([b.id, a.id]);
    m.minimize(a.id);
    expect(m.get(a.id)!.minimized).toBe(true);
    expect(m.focused()).toBe(b.id); // 焦點移到下一個
    m.focus(a.id);
    expect(m.get(a.id)!.minimized).toBe(false);
    expect(m.focused()).toBe(a.id);
  });

  it('taskbar toggles between minimize and focus', () => {
    const { m } = wm();
    const a = m.open('about', 'A');
    const b = m.open('about', 'B');
    m.toggleFromTaskbar(b.id); // 已是焦點 → 最小化
    expect(m.get(b.id)!.minimized).toBe(true);
    expect(m.focused()).toBe(a.id);
    m.toggleFromTaskbar(b.id);
    expect(m.focused()).toBe(b.id);
    m.minimize(a.id);
    m.minimize(b.id);
    expect(m.focused()).toBeNull();
  });

  it('close moves focus to the next top window', () => {
    const { m, events } = wm();
    const a = m.open('about', 'A');
    const b = m.open('about', 'B');
    m.close(b.id);
    expect(m.focused()).toBe(a.id);
    expect(events.some((e) => e.type === 'close' && e.id === b.id)).toBe(true);
    m.close(a.id);
    expect(m.focused()).toBeNull();
    m.close('nope'); // 不存在時不做事
    expect(m.list()).toHaveLength(0);
  });

  it('clamps moves so the title bar stays reachable', () => {
    const { m } = wm();
    const a = m.open('about', 'A', { rect: { w: 400, h: 300 } });
    m.move(a.id, -5000, -5000);
    expect(m.get(a.id)!.rect).toMatchObject({ x: GRIP - 400, y: 0 });
    m.move(a.id, 99999, 99999);
    expect(m.get(a.id)!.rect).toMatchObject({ x: vp.w - GRIP, y: vp.h - TITLE_H });
    m.move(a.id, 10.6, 20.2);
    expect(m.get(a.id)!.rect).toMatchObject({ x: 11, y: 20 });
  });

  it('enforces min and max sizes', () => {
    const { m } = wm();
    const a = m.open('about', 'A');
    m.resize(a.id, 10, 10);
    expect(m.get(a.id)!.rect).toMatchObject({ w: MIN_W, h: MIN_H });
    m.resize(a.id, 5000, 5000);
    expect(m.get(a.id)!.rect).toMatchObject({ w: vp.w, h: vp.h });
  });

  it('maximize fills the viewport and restores the previous rect', () => {
    const { m } = wm();
    const a = m.open('about', 'A', { rect: { x: 50, y: 60, w: 400, h: 300 } });
    m.toggleMaximize(a.id);
    expect(m.displayRect(a.id)).toEqual({ x: 0, y: 0, ...vp });
    m.move(a.id, 500, 500); // 最大化時不能移動
    m.resize(a.id, 300, 300);
    m.toggleMaximize(a.id);
    expect(m.displayRect(a.id)).toEqual({ x: 50, y: 60, w: 400, h: 300 });
    expect(m.displayRect('nope')).toBeUndefined();
  });

  it('re-clamps windows when the viewport shrinks', () => {
    const { m } = wm();
    const a = m.open('about', 'A', { rect: { x: 1000, y: 600, w: 800, h: 500 } });
    m.setViewport({ w: 640, h: 480 });
    const r = m.get(a.id)!.rect;
    expect(r.w).toBeLessThanOrEqual(640);
    expect(r.h).toBeLessThanOrEqual(480);
    expect(r.x).toBeLessThanOrEqual(640 - GRIP);
    expect(r.y).toBeLessThanOrEqual(480 - TITLE_H);
    // 非常小的視窗區域也不會產生負的大小
    m.setViewport({ w: 100, h: 50 });
    expect(m.get(a.id)!.rect.w).toBe(100);
    expect(m.get(a.id)!.rect.h).toBe(50);
  });

  it('limits the number of windows and title length', () => {
    const { m } = wm();
    for (let i = 0; i < MAX_WINDOWS; i++) m.open('about', 'x');
    expect(() => m.open('about', 'x')).toThrow();
    const { m: m2 } = wm();
    expect(m2.open('about', 'x'.repeat(1000)).title).toHaveLength(200);
  });

  it('setTitle and cascade emit changes', () => {
    const { m, events } = wm();
    const a = m.open('about', 'A');
    m.toggleMaximize(a.id);
    m.setTitle(a.id, 'New');
    m.cascade();
    expect(m.get(a.id)).toMatchObject({ title: 'New', maximized: false, rect: { x: 24, y: 24 } });
    expect(events.filter((e) => e.type === 'change').length).toBeGreaterThan(2);
  });
});

describe('layout serialization', () => {
  it('round-trips through JSON, preserving order, state and focus', () => {
    const { m } = wm();
    const a = m.open('about', 'A', { rect: { x: 10, y: 20, w: 300, h: 200 }, args: { path: 'user:/a.txt' } });
    const b = m.open('files', 'B');
    const c = m.open('about', 'C');
    m.toggleMaximize(b.id); // 最大化也會提到最上層：A, C, B
    m.minimize(c.id);
    m.focus(a.id); // C, B, A
    const json = JSON.parse(JSON.stringify(m.serialize()));

    const { m: m2 } = wm();
    const n = m2.restore(parseLayout(json), (id) => id === 'about' || id === 'files');
    expect(n).toBe(3);
    const ws = m2.list();
    expect(ws.map((w) => w.title)).toEqual(['C', 'B', 'A']);
    expect(ws[0].minimized).toBe(true);
    expect(ws[1].maximized).toBe(true);
    expect(ws[2].rect).toEqual({ x: 10, y: 20, w: 300, h: 200 });
    expect(ws[2].args).toEqual({ path: 'user:/a.txt' });
    expect(m2.focused()).toBe(ws[2].id);
  });

  it('skips unknown apps', () => {
    const { m } = wm();
    m.open('about', 'A');
    m.open('gone', 'B');
    const { m: m2 } = wm();
    expect(m2.restore(parseLayout(m.serialize()), (id) => id === 'about')).toBe(1);
  });

  it('rejects malformed or hostile stored data', () => {
    expect(parseLayout(null)).toEqual([]);
    expect(parseLayout('x')).toEqual([]);
    expect(parseLayout({ version: 2, windows: [] })).toEqual([]);
    expect(parseLayout({ version: 1, windows: 'x' })).toEqual([]);
    const good = { appId: 'about', title: 'T', rect: { x: 1, y: 2, w: 300, h: 200 } };
    const parsed = parseLayout({
      version: 1,
      windows: [
        good,
        { ...good, appId: '../../evil' },
        { ...good, appId: 'javascript:alert(1)' },
        { ...good, rect: { x: 'a', y: 1, w: 1, h: 1 } },
        { ...good, rect: { x: Infinity, y: 1, w: 1, h: 1 } },
        { ...good, rect: { x: 1e300, y: 1, w: 1, h: 1 } },
        { ...good, title: { toString: 1 }, args: { a: 'b', n: 5, ['x'.repeat(100)]: 'long key', big: 'y'.repeat(5000) } },
        JSON.parse('{"appId":"about","rect":{"x":1,"y":1,"w":1,"h":1},"args":{"__proto__":"polluted"}}'),
        'string entry',
        null,
      ],
    });
    expect(parsed).toHaveLength(3);
    expect(parsed[1].title).toBe('about'); // 非字串標題改用 appId
    expect(parsed[1].args).toEqual({ a: 'b' });
    expect(Object.getPrototypeOf(parsed[2].args)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    // 視窗數上限
    expect(parseLayout({ version: 1, windows: Array(500).fill(good) })).toHaveLength(MAX_WINDOWS);
  });

  it('restored rects are clamped to the current viewport', () => {
    const { m } = wm();
    m.restore(parseLayout({ version: 1, windows: [{ appId: 'about', title: 'A', rect: { x: -9000, y: 9000, w: 1, h: 99999 } }] }), () => true);
    const r = m.list()[0].rect;
    expect(r.x).toBeGreaterThanOrEqual(GRIP - r.w);
    expect(r.y).toBeLessThanOrEqual(vp.h - TITLE_H);
    expect(r.w).toBe(MIN_W);
    expect(r.h).toBe(vp.h);
  });
});
