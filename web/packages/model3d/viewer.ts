// three.js 3D 檢視器：載入 GLB、軌道控制、剖面、量測、材質覆寫、模型變換（KiCad 語意）、疊加物件與資源釋放。
// 嚴格 CSP 相容：不使用 eval、不產生 <style>／style 屬性字串（只用 CSSOM 屬性賦值）、不使用 blob: 的 fetch。
import {
  AxesHelper, Box3, BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, GridHelper, Group, HemisphereLight, Line,
  LineBasicMaterial, Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PerspectiveCamera, Plane, PlaneGeometry, Points, PointsMaterial,
  Raycaster, Scene, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clipPlane, isClipped, kicadModelMatrix, measure, niceGridStep, snapToTriangle, type Axis, type ClipPlane, type Measurement, type ModelPlacement, type SnapKind } from './math';
import type { Vec3 } from './mesh';

export type ViewerTheme = 'light' | 'dark';
export type ViewPreset = 'iso' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';

export interface ViewerOptions {
  theme?: ViewerTheme;
  antialias?: boolean;
  /** 預設 min(devicePixelRatio, 2)。 */
  pixelRatio?: number;
  /** 背景色（數字或 CSS 色名）；null 為透明。預設依主題。 */
  background?: number | string | null;
  /** 為 true 時保留繪圖緩衝，方便 canvas.toDataURL（會多用記憶體）。 */
  preserveDrawingBuffer?: boolean;
  /** 格線所在的 Z（mm）。預設 0（KiCad 的板面）。 */
  gridZ?: number;
}

export interface LoadedModelInfo {
  meshes: number;
  triangles: number;
  vertices: number;
  materials: number;
  /** 模型自己座標系（未套用 setTransform）的邊界框，mm。 */
  bounds: { min: Vec3; max: Vec3 } | null;
  /** GLB asset.extras.webos（單位、來源等）。 */
  extras: Record<string, unknown> | null;
}

export interface MaterialRule {
  /** 依 mesh 名稱或材質名稱比對；省略時套用到所有 mesh。 */
  match?: string | RegExp | ((mesh: Mesh, materialName: string) => boolean);
  /** 數字（0xRRGGBB，sRGB）或 CSS 色名。 */
  color?: number | string;
  opacity?: number;
  metalness?: number;
  roughness?: number;
}

export interface ClipSpec {
  axis: Axis;
  /** 世界座標中的位置，mm。 */
  offset: number;
  /** 預設保留座標 ≤ offset 的一側；flip 保留 ≥ offset。 */
  flip?: boolean;
}

export interface PickResult {
  point: Vec3;
  /** 相機到命中點的距離。 */
  distance: number;
  object: Object3D;
  meshName: string;
  materialName: string;
  faceIndex: number | null;
  /** 命中的是 addOverlay 加入的物件。 */
  overlay: boolean;
}

export interface RenderCounters {
  geometries: number;
  textures: number;
  programs: number;
  calls: number;
  triangles: number;
  lines: number;
  points: number;
}

export interface MeasurePoint {
  point: Vec3;
  snap: SnapKind;
}

export interface ViewerEvents {
  load: LoadedModelInfo;
  measure: Measurement | null;
  clip: ClipSpec | null;
}

const THEMES = {
  light: { bg: 0xf2f4f7, grid1: 0x8d98a5, grid2: 0xc9d1d9, sky: 0xffffff, ground: 0x8a8f98, hemi: 1.4, key: 1.6, label: '#14202e', labelBg: 'rgba(255,255,255,0.85)' },
  dark: { bg: 0x1b1e23, grid1: 0x59616c, grid2: 0x30353c, sky: 0xdde6f5, ground: 0x30343a, hemi: 1.0, key: 1.8, label: '#e6edf3', labelBg: 'rgba(20,24,29,0.85)' },
} as const;

const VIEW_DIRS: Record<ViewPreset, Vec3> = {
  iso: [1, -1.2, 0.9],
  top: [0, -0.0001, 1],
  bottom: [0, -0.0001, -1],
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
};

const AXIS_INDEX = { x: 0, y: 1, z: 2 } as const;
const CLICK_SLOP_PX = 4;
const SNAP_PX = 10;

function disposeMaterial(m: Material) {
  for (const v of Object.values(m)) {
    if (v && typeof v === 'object' && (v as { isTexture?: boolean }).isTexture) (v as { dispose(): void }).dispose();
  }
  m.dispose();
}

function disposeObject(root: Object3D) {
  root.traverse((o) => {
    const g = (o as Mesh).geometry as BufferGeometry | undefined;
    g?.dispose();
    const mat = (o as Mesh).material as Material | Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach(disposeMaterial);
    else if (mat) disposeMaterial(mat);
  });
}

export class Viewer3D {
  readonly canvas: HTMLCanvasElement;
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  readonly controls: OrbitControls;

  private readonly container: HTMLElement;
  private readonly placement = new Group();
  private readonly overlays = new Group();
  private readonly measureGroup = new Group();
  private readonly helpers = new Group();
  private modelRoot: Object3D | null = null;
  private modelInfo: LoadedModelInfo | null = null;
  private grid: GridHelper | null = null;
  private axes: AxesHelper | null = null;
  private clipHelper: Mesh | null = null;
  private readonly hemi: HemisphereLight;
  private readonly headlight: DirectionalLight;

  private theme: ViewerTheme;
  private bgOverride: number | string | null | undefined;
  private wireframe = false;
  private gridVisible = true;
  private axesVisible = true;
  private gridZ: number;
  private clip: ClipSpec | null = null;
  private clipPlane3: Plane | null = null;
  private placementSpec: ModelPlacement = {};
  private ownedOverlays = new Map<Object3D, boolean>();
  private overrideMaterialsMade = new Set<Material>();
  private rules: MaterialRule[] | null = null;

  private measuring = false;
  private measurePts: MeasurePoint[] = [];
  private measureResult: Measurement | null = null;
  private label: HTMLDivElement | null = null;

  private listeners = new Map<string, Set<(v: never) => void>>();
  private raf = 0;
  private dirty = true;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;
  private downPos: { x: number; y: number } | null = null;
  private readonly onChange = () => this.requestRender();
  private readonly onPointerDown = (e: PointerEvent) => {
    this.downPos = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  };
  private readonly onPointerUp = (e: PointerEvent) => {
    const d = this.downPos;
    this.downPos = null;
    if (!d || e.button !== 0 || !this.measuring) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP_PX) return;
    const r = this.canvas.getBoundingClientRect();
    this.measureClick(e.clientX - r.left, e.clientY - r.top);
  };
  private readonly onWindowResize = () => this.resize();

  constructor(container: HTMLElement, opts: ViewerOptions = {}) {
    this.container = container;
    this.theme = opts.theme ?? 'light';
    this.bgOverride = opts.background;
    this.gridZ = opts.gridZ ?? 0;
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
    container.style.overflow = 'hidden';

    this.renderer = new WebGLRenderer({ antialias: opts.antialias ?? true, alpha: true, preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(opts.pixelRatio ?? Math.min(globalThis.devicePixelRatio || 1, 2));
    this.renderer.localClippingEnabled = true;
    this.canvas = this.renderer.domElement;
    this.canvas.style.display = 'block';
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.canvas.style.touchAction = 'none';
    container.appendChild(this.canvas);

    // 模型座標與 KiCad 相同：Z 向上。
    this.camera = new PerspectiveCamera(35, 1, 0.1, 10_000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(60, -72, 54);

    this.hemi = new HemisphereLight(0xffffff, 0x888888, 1);
    this.headlight = new DirectionalLight(0xffffff, 1.5);
    this.headlight.position.set(0.4, 0.3, 1);
    this.camera.add(this.headlight);
    this.camera.add(this.headlight.target);
    this.headlight.target.position.set(0, 0, -1);
    this.scene.add(this.camera, this.hemi, this.placement, this.overlays, this.measureGroup, this.helpers);
    this.placement.matrixAutoUpdate = false;

    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', this.onChange);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(container);
    } else window.addEventListener('resize', this.onWindowResize);

    this.applyTheme();
    this.rebuildHelpers();
    this.resize();
  }

  // ───────── 事件 ─────────

  on<K extends keyof ViewerEvents>(type: K, fn: (v: ViewerEvents[K]) => void): () => void {
    const set = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, set);
    set.add(fn as (v: never) => void);
    return () => void set.delete(fn as (v: never) => void);
  }

  private emit<K extends keyof ViewerEvents>(type: K, v: ViewerEvents[K]) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) (fn as (v: ViewerEvents[K]) => void)(v);
  }

  // ───────── 尺寸與繪製 ─────────

  resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }

  requestRender(): void {
    this.dirty = true;
    if (this.raf || this.disposed) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.dirty) this.renderNow();
    });
  }

  /** 立即同步繪製一格（測試與截圖用）。 */
  renderNow(): void {
    if (this.disposed) return;
    this.dirty = false;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this.updateLabel();
  }

  /** renderer.info 的計數器（測試資源洩漏用）。 */
  get info(): RenderCounters {
    const i = this.renderer.info;
    return { geometries: i.memory.geometries, textures: i.memory.textures, programs: i.programs?.length ?? 0, calls: i.render.calls, triangles: i.render.triangles, lines: i.render.lines, points: i.render.points };
  }

  async toBlob(type = 'image/png'): Promise<Blob> {
    this.renderNow();
    return new Promise((resolve, reject) => this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), type));
  }

  // ───────── 主題 ─────────

  setTheme(theme: ViewerTheme): void {
    this.theme = theme;
    this.applyTheme();
    this.rebuildHelpers();
    this.requestRender();
  }

  /** 覆寫背景色；null 為透明；undefined 回到主題預設。 */
  setBackground(color: number | string | null | undefined): void {
    this.bgOverride = color;
    this.applyTheme();
    this.requestRender();
  }

  private applyTheme() {
    const t = THEMES[this.theme];
    const bg = this.bgOverride === undefined ? t.bg : this.bgOverride;
    if (bg === null) {
      this.renderer.setClearColor(0x000000, 0);
      this.scene.background = null;
    } else this.scene.background = new Color(bg as number | string);
    this.hemi.color.set(t.sky);
    this.hemi.groundColor.set(t.ground);
    this.hemi.intensity = t.hemi;
    this.headlight.intensity = t.key;
    if (this.label) {
      this.label.style.color = t.label;
      this.label.style.background = t.labelBg;
    }
  }

  // ───────── 載入 ─────────

  /** 載入 GLB（取代目前的模型並釋放舊資源）。 */
  async loadGlb(data: ArrayBuffer | Uint8Array): Promise<LoadedModelInfo> {
    const buf = data instanceof ArrayBuffer ? data : (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
    const gltf = await new Promise<{ scene: Object3D; asset?: { extras?: { webos?: Record<string, unknown> } } }>((resolve, reject) => new GLTFLoader().parse(buf, '', resolve as never, reject));
    if (this.disposed) {
      disposeObject(gltf.scene);
      throw new Error('viewer disposed');
    }
    this.clearModel();
    const root = gltf.scene;
    let meshes = 0;
    let triangles = 0;
    let vertices = 0;
    const mats = new Set<Material>();
    root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      meshes++;
      const g = m.geometry;
      // 沒有法線時 GLTFLoader 開 flatShading（著色器用螢幕導數算面法線），不必再算頂點法線
      const flat = (Array.isArray(m.material) ? m.material : [m.material]).every((x) => (x as MeshStandardMaterial).flatShading);
      if (!g.attributes.normal && !flat) g.computeVertexNormals();
      vertices += g.attributes.position.count;
      triangles += (g.index ? g.index.count : g.attributes.position.count) / 3;
      (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => mats.add(x));
    });
    this.modelRoot = root;
    this.placement.add(root);
    this.placement.updateMatrixWorld(true);
    this.applyMaterialState();
    const box = new Box3().setFromObject(root);
    const extras = (gltf.asset as { extras?: { webos?: Record<string, unknown> } } | undefined)?.extras?.webos ?? null;
    this.modelInfo = { meshes, triangles, vertices, materials: mats.size, bounds: box.isEmpty() ? null : { min: box.min.toArray() as Vec3, max: box.max.toArray() as Vec3 }, extras };
    this.rebuildHelpers();
    this.fitToBounds({ view: 'iso' });
    this.emit('load', this.modelInfo);
    return this.modelInfo;
  }

  get model(): LoadedModelInfo | null {
    return this.modelInfo;
  }

  /** 移除目前的模型與量測，釋放其 GPU／CPU 資源。 */
  clearModel(): void {
    this.clearMeasurement();
    if (this.modelRoot) {
      this.placement.remove(this.modelRoot);
      disposeObject(this.modelRoot);
      this.modelRoot = null;
    }
    for (const m of this.overrideMaterialsMade) disposeMaterial(m);
    this.overrideMaterialsMade.clear();
    this.modelInfo = null;
    this.requestRender();
  }

  // ───────── 變換 ─────────

  /**
   * 以 KiCad 語意放置模型（見 `kicadModelMatrix`）：M = T(offset)·Rz(−rz)·Ry(−ry)·Rx(−rx)·S(scale)；
   * offset 為 mm，rotation 為度；座標系 X 向右、Y 向上、Z 向上（封裝的 3D 座標）。
   */
  setTransform(p: ModelPlacement): void {
    this.placementSpec = { offset: p.offset && [...p.offset], rotation: p.rotation && [...p.rotation], scale: p.scale && [...p.scale] };
    this.placement.matrix.fromArray(kicadModelMatrix(p));
    this.placement.matrixWorldNeedsUpdate = true;
    this.placement.updateMatrixWorld(true);
    this.requestRender();
  }

  getTransform(): ModelPlacement {
    return structuredClone(this.placementSpec);
  }

  /** 模型目前在世界座標的邊界框（已套用 setTransform）；沒有模型時為 null。 */
  getBounds(includeOverlays = false): { min: Vec3; max: Vec3 } | null {
    const box = new Box3();
    if (this.modelRoot) box.expandByObject(this.modelRoot);
    if (includeOverlays) box.expandByObject(this.overlays);
    return box.isEmpty() ? null : { min: box.min.toArray() as Vec3, max: box.max.toArray() as Vec3 };
  }

  // ───────── 視角 ─────────

  fitToBounds(opts: { includeOverlays?: boolean; view?: ViewPreset; margin?: number } = {}): void {
    const b = this.getBounds(opts.includeOverlays ?? true) ?? { min: [-50, -50, 0] as Vec3, max: [50, 50, 20] as Vec3 };
    const box = new Box3(new Vector3(...b.min), new Vector3(...b.max));
    const center = box.getCenter(new Vector3());
    const radius = Math.max(box.getSize(new Vector3()).length() / 2, 1e-3);
    const dist = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * (opts.margin ?? 1.1);
    const dir = opts.view ? new Vector3(...VIEW_DIRS[opts.view]) : this.camera.position.clone().sub(this.controls.target);
    if (dir.lengthSq() < 1e-12) dir.set(...VIEW_DIRS.iso);
    dir.normalize();
    this.camera.near = Math.max(radius / 1000, 1e-4);
    this.camera.far = radius * 200 + dist;
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.controls.minDistance = radius * 0.01;
    this.controls.maxDistance = radius * 100;
    this.controls.update();
    this.requestRender();
  }

  setView(view: ViewPreset): void {
    this.fitToBounds({ view });
  }

  // ───────── 外觀 ─────────

  setWireframe(on: boolean): void {
    this.wireframe = on;
    this.applyMaterialState();
    this.requestRender();
  }

  setGridVisible(on: boolean): void {
    this.gridVisible = on;
    if (this.grid) this.grid.visible = on;
    this.requestRender();
  }

  setAxesVisible(on: boolean): void {
    this.axesVisible = on;
    if (this.axes) this.axes.visible = on;
    this.requestRender();
  }

  /** 材質覆寫（例如板色）。傳入 null 還原原本的材質。後面的規則覆蓋前面的。 */
  overrideMaterials(rules: MaterialRule[] | null): void {
    this.rules = rules && rules.length ? rules : null;
    if (!this.modelRoot) return;
    this.modelRoot.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      const orig = (m.userData.__origMaterial ??= m.material) as Material | Material[];
      if (Array.isArray(orig)) {
        m.material = orig.map((x) => this.materialFor(m, x));
      } else m.material = this.materialFor(m, orig);
    });
    // 沒有用到的覆寫材質立即釋放
    const inUse = new Set<Material>();
    this.modelRoot.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => inUse.add(x));
    });
    for (const x of [...this.overrideMaterialsMade]) {
      if (!inUse.has(x)) {
        disposeMaterial(x);
        this.overrideMaterialsMade.delete(x);
      }
    }
    this.applyMaterialState();
    this.requestRender();
  }

  private materialFor(mesh: Mesh, orig: Material): Material {
    if (!this.rules) return orig;
    let result: Material = orig;
    for (const r of this.rules) {
      const name = orig.name ?? '';
      const matches =
        r.match === undefined ||
        (typeof r.match === 'string' ? mesh.name === r.match || name === r.match : r.match instanceof RegExp ? r.match.test(mesh.name) || r.match.test(name) : r.match(mesh, name));
      if (!matches) continue;
      if (result === orig) {
        result = orig.clone();
        this.overrideMaterialsMade.add(result);
      }
      const std = result as MeshStandardMaterial;
      if (r.color !== undefined && std.color) std.color.set(r.color);
      if (r.opacity !== undefined) {
        std.opacity = r.opacity;
        std.transparent = r.opacity < 1;
        std.depthWrite = r.opacity >= 1;
      }
      if (r.metalness !== undefined && 'metalness' in std) std.metalness = r.metalness;
      if (r.roughness !== undefined && 'roughness' in std) std.roughness = r.roughness;
    }
    return result;
  }

  private forEachModelMaterial(fn: (m: Material) => void) {
    this.modelRoot?.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) (Array.isArray(m.material) ? m.material : [m.material]).forEach(fn);
    });
  }

  private applyMaterialState() {
    const planes = this.clipPlane3 ? [this.clipPlane3] : null;
    this.forEachModelMaterial((m) => {
      const had = m.clippingPlanes !== null;
      m.clippingPlanes = planes;
      if (had !== (planes !== null)) m.needsUpdate = true;
      (m as MeshStandardMaterial).wireframe = this.wireframe;
    });
  }

  // ───────── 剖面 ─────────

  /** 設定軸向剖面；null 取消。預設保留座標 ≤ offset 的一側。 */
  setClipping(spec: ClipSpec | null): void {
    this.clip = spec ? { ...spec } : null;
    if (spec) {
      const p: ClipPlane = clipPlane(spec.axis, spec.offset, spec.flip);
      this.clipPlane3 = new Plane(new Vector3(...p.normal), p.constant);
    } else this.clipPlane3 = null;
    this.applyMaterialState();
    this.updateClipHelper();
    this.emit('clip', this.clip);
    this.requestRender();
  }

  getClipping(): ClipSpec | null {
    return this.clip && { ...this.clip };
  }

  private updateClipHelper() {
    if (this.clipHelper) {
      this.helpers.remove(this.clipHelper);
      this.clipHelper.geometry.dispose();
      (this.clipHelper.material as Material).dispose();
      this.clipHelper = null;
    }
    if (!this.clip) return;
    const b = this.getBounds(true) ?? { min: [-50, -50, 0] as Vec3, max: [50, 50, 20] as Vec3 };
    const size = new Vector3(...b.max).sub(new Vector3(...b.min));
    const center = new Vector3(...b.min).add(new Vector3(...b.max)).multiplyScalar(0.5);
    const ext = Math.max(size.x, size.y, size.z) * 1.2 || 1;
    const mesh = new Mesh(new PlaneGeometry(ext, ext), new MeshBasicMaterial({ color: 0x3b82f6, transparent: true, opacity: 0.12, side: DoubleSide, depthWrite: false }));
    mesh.name = 'clip-helper';
    const k = AXIS_INDEX[this.clip.axis];
    if (k === 0) mesh.rotation.y = Math.PI / 2;
    else if (k === 1) mesh.rotation.x = Math.PI / 2;
    mesh.position.copy(center);
    mesh.position.setComponent(k, this.clip.offset);
    this.helpers.add(mesh);
    this.clipHelper = mesh;
  }

  // ───────── 疊加物件 ─────────

  /**
   * 加入世界座標的疊加物件（例如焊盤外框）；不受 setTransform 影響。回傳移除函式。
   * 預設檢視器擁有該物件：移除或 dispose() 時會釋放其幾何與材質；`{ dispose: false }` 表示由呼叫端管理。
   */
  addOverlay(obj: Object3D, opts: { dispose?: boolean } = {}): () => void {
    this.overlays.add(obj);
    this.ownedOverlays.set(obj, opts.dispose ?? true);
    this.requestRender();
    return () => this.removeOverlay(obj);
  }

  removeOverlay(obj: Object3D): void {
    if (!this.ownedOverlays.has(obj)) return;
    this.overlays.remove(obj);
    if (this.ownedOverlays.get(obj)) disposeObject(obj);
    this.ownedOverlays.delete(obj);
    this.requestRender();
  }

  // ───────── 拾取 ─────────

  private screenToNdc(x: number, y: number): Vector2 {
    const r = this.canvas.getBoundingClientRect();
    const w = r.width || this.canvas.clientWidth || 1;
    const h = r.height || this.canvas.clientHeight || 1;
    return new Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1);
  }

  /** 世界座標 → 畫布座標（CSS 像素，相對於畫布左上角）。 */
  projectToScreen(p: readonly number[]): { x: number; y: number; visible: boolean } {
    const v = new Vector3(p[0], p[1], p[2]).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    const w = r.width || this.canvas.clientWidth || 1;
    const h = r.height || this.canvas.clientHeight || 1;
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h, visible: v.z > -1 && v.z < 1 };
  }

  /** 在畫布座標（CSS 像素）發射線拾取最前面的物件（模型與疊加物件；被剖面切掉的部分不會被選到）。 */
  pick(x: number, y: number): PickResult | null {
    const hit = this.pickDetailed(x, y);
    if (!hit) return null;
    const { intersection: i, overlay } = hit;
    const mat = (i.object as Mesh).material;
    const m0 = Array.isArray(mat) ? mat[0] : mat;
    return { point: i.point.toArray() as Vec3, distance: i.distance, object: i.object, meshName: i.object.name, materialName: m0?.name ?? '', faceIndex: i.faceIndex ?? null, overlay };
  }

  private pickDetailed(x: number, y: number) {
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    const ray = new Raycaster();
    ray.setFromCamera(this.screenToNdc(x, y), this.camera);
    ray.params.Line = { threshold: 0.2 };
    const hits: Array<{ intersection: ReturnType<Raycaster['intersectObject']>[number]; overlay: boolean }> = [];
    const plane: ClipPlane | null = this.clip ? clipPlane(this.clip.axis, this.clip.offset, this.clip.flip) : null;
    if (this.modelRoot) {
      for (const i of ray.intersectObject(this.modelRoot, true)) if (!isClipped(plane, i.point.toArray())) hits.push({ intersection: i, overlay: false });
    }
    for (const i of ray.intersectObject(this.overlays, true)) hits.push({ intersection: i, overlay: true });
    hits.sort((a, b) => a.intersection.distance - b.intersection.distance);
    return hits[0] ?? null;
  }

  // ───────── 量測 ─────────

  setMeasureMode(on: boolean): void {
    this.measuring = on;
    this.canvas.style.cursor = on ? 'crosshair' : '';
    if (!on) this.clearMeasurement();
  }

  get measureMode(): boolean {
    return this.measuring;
  }

  getMeasurement(): Measurement | null {
    return this.measureResult;
  }

  clearMeasurement(): void {
    this.measurePts = [];
    const had = this.measureResult !== null;
    this.measureResult = null;
    this.rebuildMeasureObjects();
    if (had) this.emit('measure', null);
  }

  /** 以畫布座標（CSS 像素）做一次量測點擊（滑鼠點擊會呼叫它；測試也可直接呼叫）。第三下重新開始。 */
  measureClick(x: number, y: number): MeasurePoint | null {
    const hit = this.pickDetailed(x, y);
    if (!hit || hit.overlay) return null;
    const i = hit.intersection;
    const mesh = i.object as Mesh;
    let snapped: MeasurePoint = { point: i.point.toArray() as Vec3, snap: 'surface' };
    if (i.face) {
      const pos = mesh.geometry.attributes.position;
      const vtx = [i.face.a, i.face.b, i.face.c].map((k) => new Vector3().fromBufferAttribute(pos, k).applyMatrix4(mesh.matrixWorld).toArray() as Vec3);
      const s = snapToTriangle(i.point.toArray(), vtx as [Vec3, Vec3, Vec3], (p) => {
        const q = this.projectToScreen(p);
        return [q.x, q.y];
      }, SNAP_PX);
      snapped = { point: s.point, snap: s.kind };
    }
    if (this.measurePts.length >= 2) this.measurePts = [];
    this.measurePts.push(snapped);
    this.measureResult = this.measurePts.length === 2 ? measure(this.measurePts[0]!.point, this.measurePts[1]!.point) : null;
    this.rebuildMeasureObjects();
    this.emit('measure', this.measureResult);
    this.requestRender();
    return snapped;
  }

  private rebuildMeasureObjects() {
    for (const c of [...this.measureGroup.children]) {
      this.measureGroup.remove(c);
      disposeObject(c);
    }
    if (this.measurePts.length > 0) {
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(this.measurePts.flatMap((p) => p.point), 3));
      const pts = new Points(g, new PointsMaterial({ color: 0xff3b30, size: 9, sizeAttenuation: false, depthTest: false }));
      pts.renderOrder = 10;
      this.measureGroup.add(pts);
    }
    if (this.measurePts.length === 2) {
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(this.measurePts.flatMap((p) => p.point), 3));
      const line = new Line(g, new LineBasicMaterial({ color: 0xff3b30, depthTest: false }));
      line.renderOrder = 10;
      this.measureGroup.add(line);
    }
    if (this.measureResult) {
      if (!this.label) {
        const l = document.createElement('div');
        l.className = 'webos-m3d-label';
        const s = l.style;
        s.position = 'absolute';
        s.left = '0';
        s.top = '0';
        s.padding = '2px 6px';
        s.borderRadius = '4px';
        s.font = '12px/1.4 system-ui, sans-serif';
        s.pointerEvents = 'none';
        s.whiteSpace = 'nowrap';
        s.zIndex = '2';
        this.container.appendChild(l);
        this.label = l;
        this.applyTheme();
      }
      const d = this.measureResult;
      const f = (v: number) => (Math.abs(v) < 0.0005 ? 0 : v).toFixed(3);
      this.label.textContent = `${f(d.distance)} mm  (Δx ${f(d.delta[0])}, Δy ${f(d.delta[1])}, Δz ${f(d.delta[2])})`;
      this.label.style.display = 'block';
    } else if (this.label) this.label.style.display = 'none';
  }

  private updateLabel() {
    if (!this.label || !this.measureResult) return;
    const a = this.measureResult.a;
    const b = this.measureResult.b;
    const p = this.projectToScreen([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
    this.label.style.display = p.visible ? 'block' : 'none';
    this.label.style.transform = `translate(${Math.round(p.x + 8)}px, ${Math.round(p.y - 24)}px)`;
  }

  // ───────── 輔助物件 ─────────

  private rebuildHelpers() {
    for (const o of [this.grid, this.axes]) {
      if (o) {
        this.helpers.remove(o);
        disposeObject(o);
      }
    }
    const t = THEMES[this.theme];
    const b = this.getBounds(true);
    const half = b ? Math.max(Math.abs(b.min[0]), Math.abs(b.max[0]), Math.abs(b.min[1]), Math.abs(b.max[1]), 5) : 50;
    const step = niceGridStep(half * 2);
    const cells = Math.min(200, Math.max(2, Math.ceil(half / step) * 2));
    this.grid = new GridHelper(cells * step, cells, t.grid1, t.grid2);
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.z = this.gridZ;
    this.grid.visible = this.gridVisible;
    this.grid.name = 'grid';
    this.axes = new AxesHelper(Math.max(half * 0.6, 1));
    this.axes.visible = this.axesVisible;
    this.axes.name = 'axes';
    this.helpers.add(this.grid, this.axes);
    this.updateClipHelper();
  }

  // ───────── 釋放 ─────────

  /** 釋放全部資源：取消排程、移除監聽、釋放幾何／材質／貼圖、renderer.dispose()、移除 canvas。可重複呼叫。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('resize', this.onWindowResize);
    this.controls.removeEventListener('change', this.onChange);
    this.controls.dispose();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.clearModel();
    for (const [o, own] of this.ownedOverlays) {
      this.overlays.remove(o);
      if (own) disposeObject(o);
    }
    this.ownedOverlays.clear();
    disposeObject(this.helpers);
    this.helpers.clear();
    disposeObject(this.measureGroup);
    this.measureGroup.clear();
    this.label?.remove();
    this.label = null;
    this.headlight.dispose();
    this.hemi.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.listeners.clear();
    this.scene.clear();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }
}
