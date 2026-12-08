// 封裝的 3D 預覽（14-F）：Footprint Properties › 3D Models 的 Preview 與 3D Viewer 視窗共用。
// 板子＝封裝外框加 1 mm 邊的 1.6 mm 板，上表面貼一張用 2D 繪圖畫出的焊盤／絲印貼圖（KiCad 預覽畫面的樣子：
// 深綠防焊、淺灰焊盤、白色絲印）；每個顯示中的模型以 KiCad 的變換（D14M-14）疊上去。
// 座標：3D 的 X＝封裝 x、Y＝−y（KiCad 3D 是 Y 向上）、Z 向上，板子上表面在 z＝0。
import { BoxGeometry, CanvasTexture, Group, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, type Material, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Viewer3D, kicadModelMatrix } from '@webos/model3d';
import { buildScene, drawFootprint, type BoardPalette, type ModelRef } from '@webos/fp-editor';
import type { FootprintShape } from '@webos/eda-core';
import type { LoadedModel } from './models3d';
import type { ModelPreview, PreviewView } from './fp-models-tab';

const BOARD_THICKNESS = 1.6;
const MARGIN = 1;
const COLORS = { mask: '#1d3b2b', body: '#183022', copper: '#d2d2d2', silk: '#f2f2f2', hole: '#101010' };

/** 預覽用色盤：只畫正面銅與絲印。 */
function previewPalette(base: BoardPalette): BoardPalette {
  const c = (hex: string) => ({ hex, alpha: 1 });
  return {
    ...base,
    background: c(COLORS.mask),
    layers: { ...base.layers, 'F.Cu': c(COLORS.copper), 'B.Cu': c(COLORS.copper), 'F.SilkS': c(COLORS.silk), 'F.Paste': c(COLORS.copper), 'F.Mask': c(COLORS.copper) },
    holeRing: c(COLORS.copper),
    npthHole: c(COLORS.mask),
    padNumber: c(COLORS.copper),
  };
}

interface Slot {
  ref: ModelRef;
  obj: Object3D | null;
  remove: (() => void) | null;
  token: number;
}

export interface PreviewDeps {
  palette: BoardPalette;
  load(path: string): Promise<LoadedModel>;
  /** 模型載入失敗或完成（狀態列／訊息用）。 */
  onStatus?(text: string, error: boolean): void;
  /** Reload：清掉載入記錄（重新讀檔；GLB 快取仍有效）。 */
  forget?(): void;
  /** 第一次看到板子時的視角（Properties 的 Preview 是 top，3D Viewer 是 iso）。 */
  initialView?: PreviewView;
}

export class FootprintPreview3D implements ModelPreview {
  readonly viewer: Viewer3D;
  private removeBoard: (() => void) | null = null;
  private board: Group | null = null;
  private boardVisible = true;
  private models: Slot[] = [];
  private token = 0;
  private fitted = false;

  constructor(
    host: HTMLElement,
    private deps: PreviewDeps,
  ) {
    this.viewer = new Viewer3D(host, { theme: 'light', background: '#c9cbe0' });
    this.viewer.setGridVisible(false);
  }

  /** 板子與 2D 貼圖。 */
  setFootprint(shape: FootprintShape): void {
    this.removeBoard?.();
    const scene = buildScene(shape, {
      palette: previewPalette(this.deps.palette),
      layerVisible: (l) => l === 'F.Cu' || l === 'F.SilkS' || l === '*.Cu',
      showPadNumbers: false,
      showValues: false,
    });
    const bb = scene.bbox ?? { minX: -1, minY: -1, maxX: 1, maxY: 1 };
    const minX = bb.minX - MARGIN;
    const maxX = bb.maxX + MARGIN;
    const minY = bb.minY - MARGIN;
    const maxY = bb.maxY + MARGIN;
    const w = maxX - minX;
    const h = maxY - minY;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    // 貼圖：長邊 1024 px
    const px = 1024 / Math.max(w, h);
    const cw = Math.max(16, Math.round(w * px));
    const ch = Math.max(16, Math.round(h * px));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    if (ctx) drawFootprint(ctx, scene, { cx, cy, scale: px }, cw, ch, 1, { palette: previewPalette(this.deps.palette), grid: null });
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    const g = new Group();
    const body = new Mesh(new BoxGeometry(w, h, BOARD_THICKNESS), new MeshStandardMaterial({ color: COLORS.body, roughness: 0.8 }));
    body.position.set(cx, -cy, -BOARD_THICKNESS / 2 - 0.01);
    const top = new Mesh(new PlaneGeometry(w, h), new MeshStandardMaterial({ map: tex, roughness: 0.6 }));
    top.position.set(cx, -cy, 0);
    g.add(body, top);
    g.visible = this.boardVisible;
    this.board = g;
    this.removeBoard = this.viewer.addOverlay(g);
    if (!this.fitted) this.fit();
  }

  fit(view: PreviewView = this.deps.initialView ?? 'iso'): void {
    this.fitted = true;
    this.viewer.fitToBounds({ view, includeOverlays: true });
  }

  setView(v: PreviewView): void {
    this.fit(v);
  }

  setBoardVisible(on: boolean): void {
    this.boardVisible = on;
    if (this.board) this.board.visible = on;
    this.viewer.requestRender();
  }

  /** 重新載入全部模型（下一次 setModels 時）。 */
  reload(): void {
    for (const m of this.models) m.remove?.();
    this.models = [];
    this.deps.forget?.();
  }

  /** 換一組模型（路徑變了才重新載入；只改變換時立即更新）。 */
  setModels(refs: readonly ModelRef[]): void {
    const keep = this.models;
    this.models = refs.map((ref, i) => {
      const old = keep[i];
      if (old && old.ref.path === ref.path) {
        old.ref = ref;
        this.place(old);
        return old;
      }
      old?.remove?.();
      const slot: Slot = { ref, obj: null, remove: null, token: ++this.token };
      if (ref.path.trim()) void this.loadInto(slot);
      return slot;
    });
    for (const old of keep.slice(refs.length)) old.remove?.();
    this.viewer.requestRender();
  }

  /** 已載入（含失敗）的模型數；測試用。 */
  get loadedCount(): number {
    return this.models.filter((m) => m.obj).length;
  }

  private async loadInto(slot: Slot): Promise<void> {
    const t = slot.token;
    try {
      const r = await this.deps.load(slot.ref.path);
      if (!this.models.includes(slot) || slot.token !== t) return;
      // GLTFLoader 只讀不改：整段時直接用，不複製
      const g = r.glb;
      const buf = g.byteOffset === 0 && g.byteLength === g.buffer.byteLength ? (g.buffer as ArrayBuffer) : (g.slice().buffer as ArrayBuffer);
      const gltf = await new GLTFLoader().parseAsync(buf, '');
      if (!this.models.includes(slot)) return;
      const holder = new Group();
      holder.add(gltf.scene);
      holder.matrixAutoUpdate = false;
      slot.obj = holder;
      slot.remove = this.viewer.addOverlay(holder);
      this.place(slot);
      this.deps.onStatus?.(`${slot.ref.path}：${r.memo ? '已載入' : r.hit ? '快取' : '轉檔'} ${Math.round(r.ms)} ms`, false);
    } catch (e) {
      this.deps.onStatus?.(`${slot.ref.path}：${e instanceof Error ? e.message : String(e)}`, true);
    }
  }

  private place(slot: Slot): void {
    const o = slot.obj;
    if (!o) return;
    const r = slot.ref;
    o.visible = r.show;
    o.matrix.copy(new Matrix4().fromArray(kicadModelMatrix({ offset: r.offset, rotation: r.rotate, scale: r.scale }) as number[]));
    o.matrixWorldNeedsUpdate = true;
    o.traverse((x) => {
      const m = (x as Mesh).material as Material | Material[] | undefined;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        const base = (mat.userData.baseOpacity ??= mat.opacity) as number;
        mat.opacity = base * r.opacity;
        mat.transparent = mat.opacity < 1;
        mat.needsUpdate = true;
      }
    });
    this.viewer.requestRender();
  }

  dispose(): void {
    this.models = [];
    this.board = null;
    this.viewer.dispose();
  }
}
