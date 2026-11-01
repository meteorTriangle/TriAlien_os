import { describe, expect, it } from 'vitest';
import { CircleBatch, packColor } from './batch';
import { Renderer2D } from './renderer';
import { Scene } from './scene';
import { buildAtlas } from './text';
import { View2D } from './view';

interface Call {
  fn: string;
  args: unknown[];
}

/** 記錄所有呼叫的假 WebGL2 context：驗證我們發出的命令（不產生像素）。 */
function fakeGL() {
  const calls: Call[] = [];
  let id = 0;
  const target: Record<string, unknown> = {
    canvas: undefined,
    drawingBufferWidth: 800,
    drawingBufferHeight: 600,
    getShaderParameter: () => true,
    getProgramParameter: () => true,
    getExtension: () => null,
    getParameter: () => 'FakeGPU',
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
  };
  const gl = new Proxy(target, {
    get(t, prop: string) {
      if (prop in t) return t[prop];
      if (/^[A-Z0-9_]+$/.test(prop)) return prop; // 常數
      return (...args: unknown[]) => {
        calls.push({ fn: prop, args });
        return /^create/.test(prop) ? { id: ++id, kind: prop } : undefined;
      };
    },
  }) as unknown as WebGL2RenderingContext;
  return { gl, calls, count: (fn: string) => calls.filter((c) => c.fn === fn).length, named: (fn: string) => calls.filter((c) => c.fn === fn) };
}

function bigScene(n: number) {
  const scene = new Scene();
  const lines = scene.layer('lines').addLines({ widthUnit: 'screen', cap: 'flat' }, n);
  const col = packColor(1, 1, 1, 1);
  for (let i = 0; i < n; i++) lines.add(i % 1000, Math.floor(i / 1000), (i % 1000) + 5, Math.floor(i / 1000) + 3, 1, col);
  return { scene, lines };
}

describe('Renderer2D (against a recording fake GL)', () => {
  it('draws 100k line segments with ONE instanced draw call and uploads the buffer once', () => {
    const { gl, count, named } = fakeGL();
    const r = new Renderer2D(gl, { dpr: 1 });
    const { scene } = bigScene(100_000);
    const view = new View2D({ width: 800, height: 600, zoom: 1, cx: 500, cy: 50 });

    const first = r.render(scene, view);
    expect(first.drawCalls).toBe(1);
    expect(first.instances).toBe(100_000);
    expect(count('drawArraysInstanced')).toBe(1);
    expect(named('drawArraysInstanced')[0].args).toEqual(['TRIANGLE_STRIP', 0, 4, 100_000]);
    expect(count('bufferData')).toBe(1);
    expect((named('bufferData')[0].args[1] as Float32Array).length).toBe(100_000 * 6);
    expect(first.uploadedBytes).toBe(100_000 * 6 * 4);

    // 之後的每一幀：只改視圖 uniform，不再上傳
    for (let i = 0; i < 10; i++) {
      view.panBy(5, 3);
      view.zoomAt(100, 100, 1.01);
      const st = r.render(scene, view);
      expect(st.drawCalls).toBe(1);
      expect(st.uploadedBytes).toBe(0);
    }
    expect(count('bufferData')).toBe(1);
    expect(count('bufferSubData')).toBe(0);
    expect(count('drawArraysInstanced')).toBe(11);
    // 每幀的 uniform 更新：uCenter／uScale／uPx（以及圖層 alpha、線寬單位、端點樣式）
    const centers = named('uniform2f').filter((c) => (c.args[0] as { name: string }).name === 'uCenter');
    expect(centers).toHaveLength(11);
    expect(new Set(centers.map((c) => String(c.args.slice(1)))).size).toBe(11);
    r.dispose();
  });

  it('re-uploads only when a batch changes (bufferSubData when it still fits)', () => {
    const { gl, count } = fakeGL();
    const r = new Renderer2D(gl, { dpr: 1 });
    const { scene, lines } = bigScene(1000);
    const view = new View2D({ width: 100, height: 100 });
    r.render(scene, view);
    r.render(scene, view);
    expect(count('bufferData')).toBe(1);
    lines.set(0, 0, 0, 1, 1, 1, 0);
    r.render(scene, view);
    expect(count('bufferData')).toBe(1);
    expect(count('bufferSubData')).toBe(1);
    lines.add(0, 0, 1, 1, 1, 0); // 超出原本的緩衝區大小：重新配置
    const st = r.render(scene, view);
    expect(count('bufferData')).toBe(2);
    expect(count('bufferSubData')).toBe(1);
    expect(st.instances).toBe(1001);
  });

  it('skips hidden and fully transparent layers and empty batches', () => {
    const { gl, count } = fakeGL();
    const r = new Renderer2D(gl, { dpr: 1 });
    const scene = new Scene();
    scene.layer('hidden', { visible: false }).addLines().add(0, 0, 1, 1, 1, 0);
    scene.layer('clear', { alpha: 0 }).addLines().add(0, 0, 1, 1, 1, 0);
    scene.layer('empty').addLines();
    const st = r.render(scene, new View2D());
    expect(st.drawCalls).toBe(0);
    expect(count('drawArraysInstanced')).toBe(0);
    expect(r.gpuBatchCount).toBe(0);
  });

  it('draws every primitive kind and passes layer alpha, width unit and cap as uniforms', () => {
    const { gl, count, named } = fakeGL();
    const r = new Renderer2D(gl, { dpr: 2 });
    const scene = new Scene();
    const layer = scene.layer('all', { alpha: 0.5 });
    layer.addLines({ widthUnit: 'screen', cap: 'flat' }).add(0, 0, 1, 1, 2, 0);
    layer.addArcs().add(0, 0, 1, 0, 1, 0.1, 0);
    layer.addCircles().add(0, 0, 1, 0);
    layer.addPolygons().addPolygon([0, 0, 1, 0, 0, 1], 0);
    const atlas = buildAtlas({ measure: () => 10, draw: (_c, cell) => new Uint8Array(cell.w * cell.h) }, { chars: 'a', fontPx: 10, spread: 1 });
    layer.addText(atlas, 'screen').addText('a', 0, 0, 0, { size: 12 });
    const st = r.render(scene, new View2D({ width: 100, height: 100, zoom: 2 }));
    expect(st.drawCalls).toBe(5);
    expect(count('drawArraysInstanced')).toBe(4);
    expect(count('drawElements')).toBe(1);
    expect(st.triangles).toBe(1);
    expect(count('texImage2D')).toBe(1); // 字型圖集只上傳一次
    r.render(scene, new View2D());
    expect(count('texImage2D')).toBe(1);
    const alphas = named('uniform1f').filter((c) => (c.args[0] as { name: string }).name === 'uAlpha').map((c) => c.args[1]);
    expect(new Set(alphas)).toEqual(new Set([0.5]));
    const wScreen = named('uniform1f').filter((c) => (c.args[0] as { name: string }).name === 'uWidthScreen').map((c) => c.args[1]);
    expect(wScreen).toContain(1);
    const px = named('uniform2f').find((c) => (c.args[0] as { name: string }).name === 'uPx')!;
    expect(px.args.slice(1)).toEqual([0.5, 0.25]); // zoom 2、dpr 2
    r.dispose();
  });

  it('releases GPU resources on release() and dispose()', () => {
    const { gl, count } = fakeGL();
    const r = new Renderer2D(gl, { dpr: 1 });
    const { scene, lines } = bigScene(10);
    r.render(scene, new View2D());
    expect(r.gpuBatchCount).toBe(1);
    r.release(lines);
    expect(r.gpuBatchCount).toBe(0);
    expect(count('deleteBuffer')).toBe(1);
    r.render(scene, new View2D());
    r.dispose();
    expect(r.gpuBatchCount).toBe(0);
    expect(count('deleteProgram')).toBe(5);
    expect(count('deleteVertexArray')).toBe(2);
    const noop = new CircleBatch();
    expect(() => r.release(noop)).not.toThrow();
  });

  it('sweeps batches that have not been drawn for a long time', () => {
    const { gl } = fakeGL();
    const r = new Renderer2D(gl, { dpr: 1 });
    const scene = new Scene();
    scene.layer('a').addLines().add(0, 0, 1, 1, 1, 0);
    r.render(scene, new View2D());
    expect(r.gpuBatchCount).toBe(1);
    scene.remove('a');
    for (let i = 0; i < 125; i++) r.render(scene, new View2D());
    expect(r.gpuBatchCount).toBe(0);
  });

  it('reports shader compile errors', () => {
    const { gl } = fakeGL();
    (gl as unknown as Record<string, unknown>).getShaderParameter = () => false;
    expect(() => new Renderer2D(gl)).toThrow('shader compile failed');
  });

  it('finish() forces a GPU sync by reading back one pixel', () => {
    const { gl, named } = fakeGL();
    const r = new Renderer2D(gl);
    r.finish();
    expect(named('readPixels')).toHaveLength(1);
    expect(named('readPixels')[0].args.slice(0, 4)).toEqual([0, 0, 1, 1]);
  });

  it('reports the renderer string', () => {
    const { gl } = fakeGL();
    expect(new Renderer2D(gl).rendererInfo()).toBe('FakeGPU');
  });
});
