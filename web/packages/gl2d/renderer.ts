// 薄薄的 WebGL2 層：編譯著色器、把批次上傳成緩衝區、每幀只更新視圖 uniform 並發出 instanced draw。
// 圖元的組裝與計算都在純邏輯模組（batch.ts 等）。
import { ARC_STRIDE, CIRCLE_STRIDE, LINE_STRIDE, TEXT_STRIDE, TRI_STRIDE, type ArcBatch, type CircleBatch, type InstanceBatch, type LineBatch, type TextBatch, type TriBatch } from './batch';
import type { Scene } from './scene';
import { ARC_FS, ARC_VS, CIRCLE_FS, CIRCLE_VS, LINE_FS, LINE_VS, TEXT_FS, TEXT_VS, TRI_FS, TRI_VS } from './shaders';
import type { GlyphAtlas } from './text';
import type { View2D } from './view';

export interface RenderStats {
  drawCalls: number;
  instances: number;
  triangles: number;
  /** 本幀上傳到 GPU 的位元組數（只有內容改變時才不為 0）。 */
  uploadedBytes: number;
  /** render() 的 CPU 時間（毫秒，只含命令提交）。 */
  cpuMs: number;
}

export interface RendererOptions {
  /** 背景色（預乘 alpha 前的 RGBA，0–1）；預設透明。 */
  clearColor?: [number, number, number, number];
  /** 裝置像素比；預設 devicePixelRatio。 */
  dpr?: number;
}

interface Program {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface Gpu {
  vao: WebGLVertexArrayObject;
  buf: WebGLBuffer;
  idx?: WebGLBuffer;
  version: number;
  bytes: number;
  usedFrame: number;
}

const F = 4;

export function createRenderer(canvas: HTMLCanvasElement, opts: RendererOptions = {}): Renderer2D {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
  if (!gl) throw new Error('WebGL2 is not available');
  return new Renderer2D(gl, opts);
}

export class Renderer2D {
  stats: RenderStats = { drawCalls: 0, instances: 0, triangles: 0, uploadedBytes: 0, cpuMs: 0 };
  clearColor: [number, number, number, number];
  dpr: number;
  private programs: Record<'line' | 'circle' | 'arc' | 'tri' | 'text', Program>;
  private cache = new Map<object, Gpu>();
  private atlases = new Map<GlyphAtlas, WebGLTexture>();
  private frame = 0;
  private syncBuf = new Uint8Array(4);
  private lost = false;
  private onLost = (ev: Event) => {
    ev.preventDefault();
    this.lost = true;
  };
  private onRestored = () => {
    this.cache.clear();
    this.atlases.clear();
    this.programs = this.buildPrograms();
    this.lost = false;
  };

  constructor(
    readonly gl: WebGL2RenderingContext,
    opts: RendererOptions = {},
  ) {
    this.clearColor = opts.clearColor ?? [0, 0, 0, 0];
    this.dpr = opts.dpr ?? (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
    this.programs = this.buildPrograms();
    const c = gl.canvas as HTMLCanvasElement | undefined;
    c?.addEventListener?.('webglcontextlost', this.onLost);
    c?.addEventListener?.('webglcontextrestored', this.onRestored);
  }

  /** GPU 描述字串（除錯資訊擴充可用時），例如 "ANGLE (… SwiftShader …)"。 */
  rendererInfo(): string {
    const gl = this.gl;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  }

  /**
   * 等 GPU 完成目前所有命令（量測繪製時間用）。`gl.finish()` 在 Chrome 中不會真的阻塞，
   * 所以讀回一個像素來強制同步。
   */
  finish(): void {
    const gl = this.gl;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.syncBuf);
  }

  /** 讓畫布的像素尺寸符合其 CSS 尺寸 × dpr；回傳 CSS 尺寸。 */
  resize(): { width: number; height: number } {
    const c = this.gl.canvas as HTMLCanvasElement;
    const width = Math.max(1, c.clientWidth);
    const height = Math.max(1, c.clientHeight);
    const w = Math.round(width * this.dpr);
    const h = Math.round(height * this.dpr);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return { width, height };
  }

  /** 繪製整個場景。 */
  render(scene: Scene, view: View2D): RenderStats {
    const t0 = performance.now();
    const gl = this.gl;
    const st: RenderStats = { drawCalls: 0, instances: 0, triangles: 0, uploadedBytes: 0, cpuMs: 0 };
    this.stats = st;
    if (this.lost) return st;
    this.frame++;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const [r, g, b, a] = this.clearColor;
    gl.clearColor(r * a, g * a, b * a, a);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const u = view.uniforms();
    const px: [number, number] = [1 / view.zoom, 1 / (view.zoom * this.dpr)];
    const setView = (p: Program) => {
      gl.useProgram(p.prog);
      gl.uniform2f(p.u.uCenter, u.center[0], u.center[1]);
      gl.uniform2f(p.u.uScale, u.scale[0], u.scale[1]);
      gl.uniform2f(p.u.uPx, px[0], px[1]);
    };

    for (const layer of scene.ordered()) {
      if (!layer.visible || layer.alpha <= 0) continue;
      for (const batch of layer.polygons) this.drawTris(batch, layer.alpha, setView, st);
      for (const batch of layer.lines) this.drawLines(batch, layer.alpha, setView, st);
      for (const batch of layer.arcs) this.drawArcs(batch, layer.alpha, setView, st);
      for (const batch of layer.circles) this.drawCircles(batch, layer.alpha, setView, st);
      for (const batch of layer.texts) this.drawText(batch, layer.alpha, setView, st);
    }
    gl.bindVertexArray(null);
    this.sweep();
    st.cpuMs = performance.now() - t0;
    return st;
  }

  dispose(): void {
    const gl = this.gl;
    for (const g of this.cache.values()) this.free(g);
    this.cache.clear();
    for (const t of this.atlases.values()) gl.deleteTexture(t);
    this.atlases.clear();
    for (const p of Object.values(this.programs)) gl.deleteProgram(p.prog);
    const c = gl.canvas as HTMLCanvasElement | undefined;
    c?.removeEventListener?.('webglcontextlost', this.onLost);
    c?.removeEventListener?.('webglcontextrestored', this.onRestored);
  }

  /** 目前持有的 GPU 緩衝區批次數（測試與除錯用）。 */
  get gpuBatchCount(): number {
    return this.cache.size;
  }

  // ---- 繪製各類圖元 ----

  private drawLines(b: LineBatch, alpha: number, setView: (p: Program) => void, st: RenderStats) {
    if (b.count === 0) return;
    const gl = this.gl;
    const p = this.programs.line;
    const gpu = this.instanced(b, st, () => {
      const s = LINE_STRIDE * F;
      this.attrib(0, 4, gl.FLOAT, false, s, 0, 1);
      this.attrib(1, 1, gl.FLOAT, false, s, 16, 1);
      this.attrib(2, 4, gl.UNSIGNED_BYTE, true, s, 20, 1);
    });
    setView(p);
    gl.uniform1f(p.u.uAlpha, alpha);
    gl.uniform1f(p.u.uWidthScreen, b.widthUnit === 'screen' ? 1 : 0);
    gl.uniform1f(p.u.uRound, b.cap === 'round' ? 1 : 0);
    gl.bindVertexArray(gpu.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.count);
    st.drawCalls++;
    st.instances += b.count;
  }

  private drawArcs(b: ArcBatch, alpha: number, setView: (p: Program) => void, st: RenderStats) {
    if (b.count === 0) return;
    const gl = this.gl;
    const p = this.programs.arc;
    const gpu = this.instanced(b, st, () => {
      const s = ARC_STRIDE * F;
      this.attrib(0, 3, gl.FLOAT, false, s, 0, 1);
      this.attrib(1, 3, gl.FLOAT, false, s, 12, 1);
      this.attrib(2, 4, gl.UNSIGNED_BYTE, true, s, 24, 1);
    });
    setView(p);
    gl.uniform1f(p.u.uAlpha, alpha);
    gl.uniform1f(p.u.uWidthScreen, b.widthUnit === 'screen' ? 1 : 0);
    gl.uniform1f(p.u.uRound, b.cap === 'round' ? 1 : 0);
    gl.bindVertexArray(gpu.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.count);
    st.drawCalls++;
    st.instances += b.count;
  }

  private drawCircles(b: CircleBatch, alpha: number, setView: (p: Program) => void, st: RenderStats) {
    if (b.count === 0) return;
    const gl = this.gl;
    const p = this.programs.circle;
    const gpu = this.instanced(b, st, () => {
      const s = CIRCLE_STRIDE * F;
      this.attrib(0, 4, gl.FLOAT, false, s, 0, 1);
      this.attrib(1, 4, gl.UNSIGNED_BYTE, true, s, 16, 1);
    });
    setView(p);
    gl.uniform1f(p.u.uAlpha, alpha);
    gl.bindVertexArray(gpu.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.count);
    st.drawCalls++;
    st.instances += b.count;
  }

  private drawText(b: TextBatch, alpha: number, setView: (p: Program) => void, st: RenderStats) {
    if (b.count === 0) return;
    const gl = this.gl;
    const p = this.programs.text;
    const gpu = this.instanced(b, st, () => {
      const s = TEXT_STRIDE * F;
      this.attrib(0, 2, gl.FLOAT, false, s, 0, 1);
      this.attrib(1, 4, gl.FLOAT, false, s, 8, 1);
      this.attrib(2, 4, gl.FLOAT, false, s, 24, 1);
      this.attrib(3, 1, gl.FLOAT, false, s, 40, 1);
      this.attrib(4, 4, gl.UNSIGNED_BYTE, true, s, 44, 1);
    });
    setView(p);
    gl.uniform1f(p.u.uAlpha, alpha);
    gl.uniform1f(p.u.uSizeScreen, b.sizeUnit === 'screen' ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTexture(b.atlas));
    gl.uniform1i(p.u.uAtlas, 0);
    gl.bindVertexArray(gpu.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, b.count);
    st.drawCalls++;
    st.instances += b.count;
  }

  private drawTris(b: TriBatch, alpha: number, setView: (p: Program) => void, st: RenderStats) {
    if (b.indexCount === 0) return;
    const gl = this.gl;
    const p = this.programs.tri;
    let g = this.cache.get(b);
    if (!g) {
      g = { vao: gl.createVertexArray()!, buf: gl.createBuffer()!, idx: gl.createBuffer()!, version: -1, bytes: 0, usedFrame: 0 };
      this.cache.set(b, g);
    }
    g.usedFrame = this.frame;
    gl.bindVertexArray(g.vao);
    if (g.version !== b.version) {
      gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
      gl.bufferData(gl.ARRAY_BUFFER, b.vertexData, gl.STATIC_DRAW);
      const s = TRI_STRIDE * F;
      this.attrib(0, 2, gl.FLOAT, false, s, 0, 0);
      this.attrib(1, 4, gl.UNSIGNED_BYTE, true, s, 8, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.idx!);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, b.indexData, gl.STATIC_DRAW);
      g.version = b.version;
      st.uploadedBytes += b.vertexData.byteLength + b.indexData.byteLength;
    }
    setView(p);
    gl.uniform1f(p.u.uAlpha, alpha);
    gl.drawElements(gl.TRIANGLES, b.indexCount, gl.UNSIGNED_INT, 0);
    st.drawCalls++;
    st.triangles += b.indexCount / 3;
  }

  // ---- 資源管理 ----

  /** 取得（必要時建立並上傳）實例批次的 GPU 資源；版本沒變就完全不碰緩衝區。 */
  private instanced(b: InstanceBatch, st: RenderStats, setup: () => void): Gpu {
    const gl = this.gl;
    let g = this.cache.get(b);
    if (!g) {
      g = { vao: gl.createVertexArray()!, buf: gl.createBuffer()!, version: -1, bytes: 0, usedFrame: 0 };
      this.cache.set(b, g);
    }
    g.usedFrame = this.frame;
    if (g.version !== b.version) {
      gl.bindVertexArray(g.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.buf);
      const data = b.data;
      if (data.byteLength > g.bytes) {
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        g.bytes = data.byteLength;
      } else {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      }
      setup();
      g.version = b.version;
      st.uploadedBytes += data.byteLength;
    }
    return g;
  }

  private attrib(loc: number, size: number, type: number, normalized: boolean, stride: number, offset: number, divisor: number) {
    const gl = this.gl;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, type, normalized, stride, offset);
    gl.vertexAttribDivisor(loc, divisor);
  }

  private atlasTexture(atlas: GlyphAtlas): WebGLTexture {
    let t = this.atlases.get(atlas);
    if (t) return t;
    const gl = this.gl;
    t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, atlas.width, atlas.height, 0, gl.RED, gl.UNSIGNED_BYTE, atlas.data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.atlases.set(atlas, t);
    return t;
  }

  /** 釋放這一幀沒有被繪製（圖層被移除或隱藏太久）的批次。 */
  private sweep() {
    if (this.cache.size === 0) return;
    for (const [k, g] of this.cache) {
      if (this.frame - g.usedFrame > 120) {
        this.free(g);
        this.cache.delete(k);
      }
    }
  }

  /** 立刻釋放指定批次的 GPU 資源（批次被丟棄時呼叫）。 */
  release(batch: object): void {
    const g = this.cache.get(batch);
    if (!g) return;
    this.free(g);
    this.cache.delete(batch);
  }

  private free(g: Gpu) {
    const gl = this.gl;
    gl.deleteVertexArray(g.vao);
    gl.deleteBuffer(g.buf);
    if (g.idx) gl.deleteBuffer(g.idx);
  }

  // ---- 著色器 ----

  private buildPrograms() {
    return {
      line: this.program(LINE_VS, LINE_FS, ['uCenter', 'uScale', 'uPx', 'uAlpha', 'uWidthScreen', 'uRound']),
      circle: this.program(CIRCLE_VS, CIRCLE_FS, ['uCenter', 'uScale', 'uPx', 'uAlpha']),
      arc: this.program(ARC_VS, ARC_FS, ['uCenter', 'uScale', 'uPx', 'uAlpha', 'uWidthScreen', 'uRound']),
      tri: this.program(TRI_VS, TRI_FS, ['uCenter', 'uScale', 'uPx', 'uAlpha']),
      text: this.program(TEXT_VS, TEXT_FS, ['uCenter', 'uScale', 'uPx', 'uAlpha', 'uSizeScreen', 'uAtlas']),
    };
  }

  private program(vs: string, fs: string, uniforms: string[]): Program {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s);
        gl.deleteShader(s);
        throw new Error(`shader compile failed: ${log}`);
      }
      return s;
    };
    const v = compile(gl.VERTEX_SHADER, vs);
    const f = compile(gl.FRAGMENT_SHADER, fs);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, v);
    gl.attachShader(prog, f);
    gl.linkProgram(prog);
    gl.deleteShader(v);
    gl.deleteShader(f);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`program link failed: ${gl.getProgramInfoLog(prog)}`);
    const u: Record<string, WebGLUniformLocation | null> = {};
    for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
    return { prog, u };
  }
}
