// 原理圖編輯器的邏輯層（不依賴 DOM，可在 Node 測試）：專案載入／儲存、檢視座標、命中測試、工具互動。
import { Selection } from '@webos/cmd';
import { incrementLabel, overrideFor, type FilterKey, type GridPrefs, type OverrideKey } from '@webos/kicad-ui';
import { GLOBAL_SYM_LIB_TABLE, USER_SYM_LIB_TABLE, SYMBOL_INDEX_PATH, parseSymbolIndex, type SymbolIndexLib, KICAD_PATH_VARS, LibTable, libUriToPath, ProjectDoc, SchematicDoc, SList, SymbolLibDoc, getAt, groupIndex, groupLeaves, groupMembers, readPts, readSheet, selectableGroupOf, type Vec2 } from '@webos/eda-core';
import {
  SchEditor,
  applyAnnotation,
  buildGraph,
  planAnnotation,
  buildScene,
  ercSettingsFromProject,
  netclassNamesFromProject,
  loadDesign,
  runErc,
  cellAt,
  symbolPinPositions,
  tableOwners,
  textWidth,
  type Design,
  blockSheetDoc,
  type ErcContext,
  type ErcReport,
  type ErcViolation,
  type LabelShape,
  type Prim,
  type Scene,
  type SchGraph,
  type SheetInst,
} from '@webos/sch-tools';
import type { SchContextKind } from '@webos/kicad-ui';
import { resolveRel } from './save-as';

export interface FileIO {
  readText(path: string): Promise<string>;
  /** 寫入（覆蓋）。 */
  writeText(path: string, text: string): Promise<void>;
  /** 目錄內的檔名（讀不到回傳空陣列）。 */
  list(dir: string): Promise<string[]>;
}

export const GRID = 1.27;
/** `#rrggbb` → KiCad 的 (r g b a) 四元組（a 一律 1）；空字串＝未設定。 */
export const rgbaOf = (hex: string): [number, number, number, number] | undefined => (/^#[0-9a-f]{6}$/i.test(hex) ? [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 1] : undefined);
export const snapTo = (v: number, g = GRID): number => (g > 0 ? Math.round(v / g) * g : v);
export const snapPoint = (p: Vec2, g = GRID): Vec2 => (g > 0 ? { x: Math.round(snapTo(p.x, g) * 1e4) / 1e4, y: Math.round(snapTo(p.y, g) * 1e4) / 1e4 } : { x: p.x, y: p.y });

export const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('/') + 1 || path.indexOf(':/') + 2);
export const joinPath = (dir: string, name: string): string => (dir.endsWith('/') ? dir : dir + '/') + name;

// ───────────── KiCad 官方函式庫 ─────────────

export { GLOBAL_SYM_LIB_TABLE, USER_SYM_LIB_TABLE, SYMBOL_INDEX_PATH, parseSymbolIndex, KICAD_PATH_VARS, libUriToPath };
export const GLOBAL_FP_LIB_TABLE = 'kicad:/template/fp-lib-table';
export const kicadSymbolLibPath = (name: string): string => `${KICAD_PATH_VARS.KICAD10_SYMBOL_DIR}/${name}.kicad_sym`;

export interface SymbolLibInfo {
  nickname: string;
  descr: string;
  /** 解析後的 VFS 路徑；URI 用了無法解析的變數或本機絕對路徑時沒有。 */
  path?: string;
  source: 'project' | 'global' | 'file';
}

/** 符號索引中的一個符號。 */
export interface IndexedSymbol {
  lib: string;
  name: string;
  description: string;
  keywords: string;
  units: number;
  power: boolean;
  /** 衍生符號的父符號（索引 format 2 起）。 */
  extends?: string;
}

async function readLibTable(io: FileIO, path: string): Promise<ReturnType<LibTable['entries']>> {
  try {
    return LibTable.parse(await io.readText(path)).entries();
  } catch {
    return [];
  }
}
export const stemOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1).replace(/\.kicad_sch$/, '');

/** 已載入的專案：根圖、子圖、專案檔、庫表，以及每個文件各自的編輯器（各自的復原歷史）。 */
export class ProjectState {
  design!: Design;
  graph?: SchGraph;
  currentIndex = 0;
  readonly editors = new Map<SchematicDoc, SchEditor>();
  /** 文件 → 檔案路徑（新建的子圖在存檔時才寫出）。 */
  readonly paths = new Map<SchematicDoc, string>();
  readonly byFile = new Map<string, SchematicDoc>();
  readonly newDocs = new Set<SchematicDoc>();
  symLibNames = new Set<string>();
  fpLibNames = new Set<string>();
  private libs?: Map<string, SymbolLibDoc>;

  constructor(
    readonly rootPath: string,
    readonly root: SchematicDoc,
    public project: ProjectDoc | undefined,
    readonly dir: string,
  ) {
    this.paths.set(root, rootPath);
    this.rebuild();
  }

  get rootFile(): string {
    return this.rootPath.slice(this.rootPath.lastIndexOf('/') + 1);
  }

  get projectName(): string {
    return stemOf(this.rootPath);
  }

  /** 重新展開階層與連通圖（編輯後呼叫）。 */
  rebuild(): void {
    this.design = loadDesign(this.root, (f) => this.byFile.get(f), { rootFile: this.rootFile, project: this.project, projectName: this.projectName });
    this.graph = undefined;
    if (this.currentIndex >= this.design.sheets.length) this.currentIndex = 0;
  }

  get current(): SheetInst {
    return this.design.sheets[this.currentIndex]!;
  }

  getGraph(): SchGraph {
    return (this.graph ??= buildGraph(this.design));
  }

  /** 該圖紙實例的編輯器（以文件為單位共用歷史；新建時以該實例的路徑寫 instances）。 */
  editorFor(inst: SheetInst = this.current): SchEditor {
    let ed = this.editors.get(inst.doc);
    if (!ed) {
      ed = new SchEditor(inst.doc, { projectName: this.projectName, instancePath: inst.instancePath });
      this.editors.set(inst.doc, ed);
    }
    return ed;
  }

  editorOfDoc = (doc: SchematicDoc): SchEditor => this.editorFor(this.design.sheets.find((s) => s.doc === doc) ?? this.current);

  /** 自訂圖框（`.kicad_wks`）的內容；沒有指定或讀不到時用內建的。 */
  drawingSheet?: string;
  /** 專案檔（`.kicad_pro`）有未儲存的變更（頁面設定的圖框檔、文字變數）。 */
  projectDirty = false;

  get projectPath(): string {
    return this.rootPath.replace(/\.kicad_sch$/, '.kicad_pro');
  }

  /** 專案指定的圖框檔路徑（VFS）；`${KIPRJMOD}` 與相對路徑以專案資料夾為準。空字串＝內建。 */
  drawingSheetFile(): string {
    const v = this.project?.get('schematic', 'page_layout_descr_file');
    const raw = typeof v === 'string' ? v.trim() : '';
    if (!raw) return '';
    const rel = raw.replace(/^\$\{KIPRJMOD\}[\\/]?/, '');
    return /^[A-Za-z0-9_-]+:\//.test(rel) ? rel : joinPath(this.dir, rel);
  }

  async loadDrawingSheet(io: FileIO): Promise<void> {
    const file = this.drawingSheetFile();
    this.drawingSheet = undefined;
    if (!file) return;
    try {
      this.drawingSheet = await io.readText(file);
    } catch {
      /* 找不到：用內建圖框 */
    }
  }

  /** 開啟中的原理圖檔案路徑。 */
  filePaths(): string[] {
    return [...this.paths.values()];
  }

  /** 有未儲存變更的文件。 */
  dirtyDocs(): SchematicDoc[] {
    const out: SchematicDoc[] = [];
    for (const [doc, ed] of this.editors) if (ed.history.dirty) out.push(doc);
    for (const d of this.newDocs) if (!out.includes(d)) out.push(d);
    return out;
  }

  get dirty(): boolean {
    return this.dirtyDocs().length > 0 || this.projectDirty;
  }

  /** 登錄新建的子圖（`addSheet({ createChild: true })` 的結果）；存檔時一併寫出。 */
  registerChild(file: string, doc: SchematicDoc): void {
    this.byFile.set(file, doc);
    this.paths.set(doc, resolveRel(this.dir, file) ?? joinPath(this.dir, file));
    this.newDocs.add(doc);
    this.rebuild();
  }

  /** 儲存所有有變更的文件；成功後標記為已儲存。回傳寫出的檔案路徑。 */
  async save(io: FileIO): Promise<string[]> {
    const written: string[] = [];
    for (const doc of this.dirtyDocs()) {
      const p = this.paths.get(doc);
      if (!p) continue;
      await io.writeText(p, doc.serialize());
      written.push(p);
      this.editors.get(doc)?.history.markSaved();
      this.newDocs.delete(doc);
    }
    if (this.projectDirty && this.project) {
      await io.writeText(this.projectPath, this.project.serialize());
      written.push(this.projectPath);
      this.projectDirty = false;
    }
    return written;
  }

  // ───────────── 庫 ─────────────

  /**
   * 符號庫：專案 `sym-lib-table` 優先，其次是全域庫表（部署時下載的 KiCad 官方庫，`kicad:/template/sym-lib-table`），
   * 同名以專案為準（與 KiCad 相同）。官方庫有索引（`symbols-index.json`）的只在選用時才載入；其他庫（通常是專案自己的）立即載入。
   * 回傳已載入的庫。
   */
  async loadSymbolLibraries(io: FileIO): Promise<Map<string, SymbolLibDoc>> {
    if (this.libs) return this.libs;
    const libs = new Map<string, SymbolLibDoc>();
    this.libs = libs;
    const index = await this.loadSymbolIndex(io);
    const indexed = new Set(index.map((l) => kicadSymbolLibPath(l.name)));
    const project = await readLibTable(io, joinPath(this.dir, 'sym-lib-table'));
    const global = await readLibTable(io, (await io.readText(USER_SYM_LIB_TABLE).then(() => true, () => false)) ? USER_SYM_LIB_TABLE : GLOBAL_SYM_LIB_TABLE);
    for (const [entries, source] of [[project, 'project'], [global, 'global']] as const) {
      for (const e of entries) {
        if (e.disabled || this.symLibInfo.has(e.name)) continue;
        this.symLibNames.add(e.name);
        const path = libUriToPath(e.uri, this.dir);
        this.symLibInfo.set(e.name, { nickname: e.name, descr: e.descr, path, source });
        if (!path || !path.endsWith('.kicad_sym') || indexed.has(path) || source === 'global') continue;
        try {
          libs.set(e.name, SymbolLibDoc.parse(await io.readText(path)));
        } catch {
          // 讀不到或格式錯誤的庫略過
        }
      }
    }
    for (const t of [joinPath(this.dir, 'fp-lib-table'), GLOBAL_FP_LIB_TABLE]) for (const e of await readLibTable(io, t)) if (!e.disabled) this.fpLibNames.add(e.name);
    return libs;
  }

  /** 庫表改過之後：丟掉已載入的庫，下次使用時依新的庫表重新載入。 */
  resetLibraries(): void {
    this.libs = undefined;
    this.symLibInfo.clear();
    this.symLibNames.clear();
    this.fpLibNames.clear();
  }

  /** 庫表中的符號庫（暱稱 → 來源與路徑）；先呼叫 loadSymbolLibraries。 */
  readonly symLibInfo = new Map<string, SymbolLibInfo>();

  /** 取得（必要時載入）一個符號庫；不在庫表中或讀不到時丟錯。 */
  async symbolLibrary(io: FileIO, nickname: string): Promise<SymbolLibDoc> {
    const libs = await this.loadSymbolLibraries(io);
    const got = libs.get(nickname);
    if (got) return got;
    const path = this.symLibInfo.get(nickname)?.path;
    if (!path) throw new Error(`符號庫 ${nickname} 不在庫表中`);
    const lib = SymbolLibDoc.parse(await io.readText(path));
    libs.set(nickname, lib);
    return lib;
  }

  /** 官方庫的索引中、目前庫表看得到的符號（暱稱以庫表為準；專案改指到別處的暱稱不列）。 */
  async indexedSymbols(io: FileIO): Promise<IndexedSymbol[]> {
    await this.loadSymbolLibraries(io);
    const byPath = new Map<string, string>();
    for (const info of this.symLibInfo.values()) if (info.path && !byPath.has(info.path)) byPath.set(info.path, info.nickname);
    const out: IndexedSymbol[] = [];
    for (const l of await this.loadSymbolIndex(io)) {
      const nick = byPath.get(kicadSymbolLibPath(l.name));
      if (nick === undefined) continue;
      for (const s of l.symbols) out.push({ lib: nick, name: s.n, description: s.d ?? '', keywords: s.k ?? '', units: s.u ?? 1, power: s.p === true, extends: s.e });
    }
    return out;
  }

  /** 官方庫是否已下載（有全域庫表）。 */
  get hasGlobalLibraries(): boolean {
    return [...this.symLibInfo.values()].some((i) => i.source === 'global');
  }

  private symbolIndex?: Promise<SymbolIndexLib[]>;

  private loadSymbolIndex(io: FileIO): Promise<SymbolIndexLib[]> {
    this.symbolIndex ??= io
      .readText(SYMBOL_INDEX_PATH)
      .then((t) => parseSymbolIndex(t))
      .catch(() => []);
    return this.symbolIndex;
  }

  /** 讓使用者從任意 `.kicad_sym` 檔加入一個庫（暱稱用檔名）。 */
  async addSymbolLibraryFile(io: FileIO, path: string): Promise<string> {
    const lib = SymbolLibDoc.parse(await io.readText(path));
    const nick = path.slice(path.lastIndexOf('/') + 1).replace(/\.kicad_sym$/, '');
    (await this.loadSymbolLibraries(io)).set(nick, lib);
    this.symLibNames.add(nick);
    this.symLibInfo.set(nick, { nickname: nick, descr: '', path, source: 'file' });
    return nick;
  }

  /** 目前文件已嵌入的符號（`Lib:Name`）。 */
  embeddedSymbols(): string[] {
    return this.current.doc.libSymbolNodes().map((s) => s.argText(0) ?? '');
  }

  ercContext(): ErcContext {
    return { symLibs: this.symLibNames.size > 0 ? this.symLibNames : undefined, fpLibs: this.fpLibNames.size > 0 ? this.fpLibNames : undefined, textVariables: new Map(this.project?.textVariables() ?? []), netclasses: netclassNamesFromProject(this.project) };
  }

  runErc(): ErcResult {
    const graph = this.getGraph();
    const report = runErc(graph, { settings: ercSettingsFromProject(this.project), context: this.ercContext() });
    return { report, items: report.violations.map((v) => ({ violation: v, label: ercLabel(v) })) };
  }
}

export interface ErcResult {
  report: ErcReport;
  items: { violation: ErcViolation; label: string }[];
}

const ercLabel = (v: ErcViolation): string => `${v.severity === 'error' ? '✖' : '⚠'} ${v.description}`;

/** 載入專案：根圖、遞迴載入子圖、`.kicad_pro`。 */
export async function loadProject(io: FileIO, rootPath: string): Promise<ProjectState> {
  const dir = dirOf(rootPath);
  const root = SchematicDoc.parse(await io.readText(rootPath));
  const pro = await io.readText(rootPath.replace(/\.kicad_sch$/, '.kicad_pro')).catch(() => '');
  let project: ProjectDoc | undefined;
  try {
    project = pro ? ProjectDoc.parse(pro) : undefined;
  } catch {
    project = undefined;
  }
  const state = new ProjectState(rootPath, root, project, dir);
  const queue: SchematicDoc[] = [root];
  while (queue.length > 0) {
    const d = queue.shift()!;
    for (const sh of d.sheets()) {
      if (state.byFile.has(sh.file)) continue;
      // Sheetfile 相對於根圖資料夾，可以含 `..`（專案外的子圖）；解析不了（原生絕對路徑、超出磁碟區）就當作找不到
      const path = resolveRel(dir, sh.file);
      if (!path) continue;
      try {
        const child = SchematicDoc.parse(await io.readText(path));
        state.byFile.set(sh.file, child);
        state.paths.set(child, path);
        queue.push(child);
      } catch {
        // 找不到的子圖：階層裡不會出現
      }
    }
  }
  state.rebuild();
  await state.loadDrawingSheet(io);
  return state;
}

// ───────────── 檢視 ─────────────

/** 世界座標（mm）與畫面像素的轉換。 */
export class Viewport {
  x = 0;
  y = 0;
  /** 像素／mm。 */
  scale = 3;

  toScreen(p: Vec2): Vec2 {
    return { x: (p.x - this.x) * this.scale, y: (p.y - this.y) * this.scale };
  }

  toWorld(p: Vec2): Vec2 {
    return { x: p.x / this.scale + this.x, y: p.y / this.scale + this.y };
  }

  /** 以畫面上的 `at`（像素）為中心縮放。 */
  zoomAt(at: Vec2, factor: number): void {
    const w = this.toWorld(at);
    this.scale = Math.max(0.2, Math.min(200, this.scale * factor));
    this.x = w.x - at.x / this.scale;
    this.y = w.y - at.y / this.scale;
  }

  pan(dxPx: number, dyPx: number): void {
    this.x -= dxPx / this.scale;
    this.y -= dyPx / this.scale;
  }

  /** 讓 `box`（mm）完整出現在 `w × h` 像素的畫面中央。 */
  /** 把 box 置中並縮放到剛好放進 w×h（扣掉四周 margin px），再乘上 factor（KiCad 的 Zoom to Fit 是 1/1.1）。 */
  fit(box: { minX: number; minY: number; maxX: number; maxY: number }, w: number, h: number, margin = 24, factor = 1): void {
    const bw = Math.max(box.maxX - box.minX, 1);
    const bh = Math.max(box.maxY - box.minY, 1);
    this.scale = Math.max(0.2, Math.min(200, Math.min((w - 2 * margin) / bw, (h - 2 * margin) / bh) * factor));
    this.x = (box.minX + box.maxX) / 2 - w / 2 / this.scale;
    this.y = (box.minY + box.maxY) / 2 - h / 2 / this.scale;
  }
}

// ───────────── 命中測試 ─────────────

function distToSeg(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
}

/** 點到繪圖元素的距離（mm）；文字用外框，內部為 0。 */
export function primDistance(p: Prim, q: Vec2): number {
  if (p.t === 'poly') {
    let d = Infinity;
    for (let i = 0; i + 1 < p.pts.length; i++) d = Math.min(d, distToSeg(q, p.pts[i]!, p.pts[i + 1]!));
    if (p.closed && p.pts.length > 2) d = Math.min(d, distToSeg(q, p.pts[p.pts.length - 1]!, p.pts[0]!));
    if (p.fill !== 'none' && p.closed && insidePoly(p.pts, q)) return 0;
    return d;
  }
  if (p.t === 'circle') return p.fill !== 'none' ? Math.max(0, Math.hypot(q.x - p.c.x, q.y - p.c.y) - p.r) : Math.abs(Math.hypot(q.x - p.c.x, q.y - p.c.y) - p.r);
  const w = textWidth(p.text, p.size);
  const h = p.size;
  // 文字外框（未旋轉時 w × h，旋轉 90° 時對調）；錨點依對齊
  const bw = p.angle === 90 ? h : w;
  const bh = p.angle === 90 ? w : h;
  let x0: number;
  let y0: number;
  if (p.angle === 90) {
    x0 = p.v === 'bottom' ? p.at.x - bw : p.v === 'top' ? p.at.x : p.at.x - bw / 2;
    y0 = p.h === 'left' ? p.at.y - bh : p.h === 'right' ? p.at.y : p.at.y - bh / 2;
  } else {
    x0 = p.h === 'left' ? p.at.x : p.h === 'right' ? p.at.x - bw : p.at.x - bw / 2;
    y0 = p.v === 'top' ? p.at.y : p.v === 'bottom' ? p.at.y - bh : p.at.y - bh / 2;
  }
  const dx = Math.max(x0 - q.x, 0, q.x - (x0 + bw));
  const dy = Math.max(y0 - q.y, 0, q.y - (y0 + bh));
  return Math.hypot(dx, dy);
}

function insidePoly(pts: Vec2[], q: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!;
    const b = pts[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const LAYER_PRIORITY: Record<string, number> = { junction: 0, noconnect: 0, label: 1, field: 2, pin: 3, symbol: 4, sheet: 4, text: 3, wire: 5, bus: 5, graphic: 6, image: 7, frame: 99 };

/**
 * 在 `q` 附近（容差 `tol` mm）取最合適的文件節點：距離近者優先，距離相近時依圖層優先序（接點、標籤在導線之上）。
 * 與 KiCad 相同，符號本體與圖紙在外框內任一點都算命中（視為距離 tol／2：線條正上方的其他物件仍優先）。
 */
export function hitTest(scene: Scene, q: Vec2, tol: number, accept?: (n: SList) => boolean): SList | undefined {
  return hitCandidates(scene, q, tol, accept)[0]?.node;
}

/** `q` 附近的全部節點，依分數由好到差（`score` 越小越好）。 */
export function hitCandidates(scene: Scene, q: Vec2, tol: number, accept?: (n: SList) => boolean): { node: SList; score: number }[] {
  const found = new Map<SList, number>();
  const offer = (node: SList, d: number, layer: string): void => {
    if (accept && !accept(node)) return;
    const score = d + (LAYER_PRIORITY[layer] ?? 5) * 1e-3;
    if (score < (found.get(node) ?? Infinity)) found.set(node, score);
  };
  const bodies = new Map<SList, { layer: string; minX: number; minY: number; maxX: number; maxY: number }>();
  for (const p of scene.prims) {
    if (!p.src || p.layer === 'frame') continue;
    const d = primDistance(p, q);
    if (d <= tol) offer(p.src, d, p.layer);
    // 外框內任一點都算命中：符號、圖紙、點陣圖、表格（KiCad 點表格的任一格選到整個表格）
    if ((p.layer === 'symbol' || p.layer === 'sheet' || p.layer === 'image' || p.src.head === 'table') && p.t !== 'text') {
      const pts = p.t === 'poly' ? p.pts : [{ x: p.c.x - p.r, y: p.c.y - p.r }, { x: p.c.x + p.r, y: p.c.y + p.r }];
      const b = bodies.get(p.src) ?? { layer: p.layer, minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
      for (const v of pts) {
        b.minX = Math.min(b.minX, v.x);
        b.minY = Math.min(b.minY, v.y);
        b.maxX = Math.max(b.maxX, v.x);
        b.maxY = Math.max(b.maxY, v.y);
      }
      bodies.set(p.src, b);
    }
  }
  for (const [node, b] of bodies) if (q.x >= b.minX && q.x <= b.maxX && q.y >= b.minY && q.y <= b.maxY) offer(node, tol / 2, b.layer);
  return [...found].map(([node, score]) => ({ node, score })).sort((a, b) => a.score - b.score);
}

/** KiCad 的選取過濾器類別。 */
export function filterKeyOf(node: SList): FilterKey {
  switch (node.head) {
    case 'symbol':
      return 'symbols';
    case 'wire':
    case 'bus':
      return 'wires';
    case 'label':
    case 'global_label':
    case 'hierarchical_label':
    case 'netclass_flag':
    case 'directive_label':
      return 'labels';
    case 'polyline':
    case 'rectangle':
    case 'circle':
    case 'arc':
    case 'bezier':
      return 'graphics';
    case 'image':
      return 'images';
    case 'text':
    case 'text_box':
      return 'text';
    case 'rule_area':
      return 'ruleAreas';
    default:
      return 'other';
  }
}

/** 點一下時分不出要選哪一個：最好的兩個以上候選分數相同（例如交叉的兩條導線）。 */
export function ambiguousHits(c: readonly { node: SList; score: number }[]): SList[] {
  const best = c[0];
  return best ? c.filter((x) => x.score - best.score < 1e-6).map((x) => x.node) : [];
}

type Box = { minX: number; minY: number; maxX: number; maxY: number };

/** 線段 `a`→`b` 與矩形有交集（含端點在內）。 */
function segmentTouchesBox(a: Vec2, b: Vec2, box: Box): boolean {
  const inside = (p: Vec2) => p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY;
  if (inside(a) || inside(b)) return true;
  if (Math.max(a.x, b.x) < box.minX || Math.min(a.x, b.x) > box.maxX || Math.max(a.y, b.y) < box.minY || Math.min(a.y, b.y) > box.maxY) return false;
  // Liang–Barsky
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - box.minX], [dx, box.maxX - a.x], [-dy, a.y - box.minY], [dy, box.maxY - a.y]] as const) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}

function primTouchesBox(p: Scene['prims'][number], box: Box): boolean {
  if (p.t === 'poly') {
    if (p.pts.length === 1) return segmentTouchesBox(p.pts[0]!, p.pts[0]!, box);
    const n = p.closed ? p.pts.length : p.pts.length - 1;
    for (let i = 0; i < n; i++) if (segmentTouchesBox(p.pts[i]!, p.pts[(i + 1) % p.pts.length]!, box)) return true;
    return false;
  }
  if (p.t === 'circle') return p.c.x + p.r >= box.minX && p.c.x - p.r <= box.maxX && p.c.y + p.r >= box.minY && p.c.y - p.r <= box.maxY;
  // 文字：以起點為左下角，寬度約 0.6 個字高×字數
  const w = p.size * 0.6 * p.text.length;
  return p.at.x <= box.maxX && p.at.x + w >= box.minX && p.at.y - p.size <= box.maxY && p.at.y >= box.minY;
}

/**
 * 框選。`crossing` 為 false（由左往右拉）：外框完全在 `box` 內的元素所屬的節點；
 * 為 true（由右往左拉，KiCad 的 crossing）：任何一部分碰到 `box` 的節點。
 */
export function boxSelect(scene: Scene, box: Box, crossing = false): SList[] {
  const inside = new Map<SList, boolean>();
  for (const p of scene.prims) {
    if (!p.src || p.layer === 'frame') continue;
    if (crossing) {
      if (primTouchesBox(p, box)) inside.set(p.src, true);
      continue;
    }
    let pts: Vec2[];
    if (p.t === 'poly') pts = p.pts;
    else if (p.t === 'circle') pts = [{ x: p.c.x - p.r, y: p.c.y - p.r }, { x: p.c.x + p.r, y: p.c.y + p.r }];
    else pts = [p.at];
    const ok = pts.every((q) => q.x >= box.minX && q.x <= box.maxX && q.y >= box.minY && q.y <= box.maxY);
    inside.set(p.src, (inside.get(p.src) ?? true) && ok);
  }
  return [...inside].filter(([, ok]) => ok).map(([n]) => n);
}

/** 節點在畫面上的外框（供縮放到某個物件）。 */
/**
 * 目前圖紙上位於 `w` 的階層圖紙（KiCad：在圖紙符號內雙擊即進入）所對應的子圖紙實例；
 * 重疊時取最小的那張。子圖檔案不存在時回傳 undefined。
 */
export function childSheetAt(state: ProjectState, w: Vec2): SheetInst | undefined {
  const cur = state.current;
  let best: { inst: SheetInst; area: number } | undefined;
  for (const node of cur.doc.sheetNodes()) {
    const sh = readSheet(node);
    const x0 = Math.min(sh.at.x, sh.at.x + sh.size.x);
    const x1 = Math.max(sh.at.x, sh.at.x + sh.size.x);
    const y0 = Math.min(sh.at.y, sh.at.y + sh.size.y);
    const y1 = Math.max(sh.at.y, sh.at.y + sh.size.y);
    if (w.x < x0 || w.x > x1 || w.y < y0 || w.y > y1) continue;
    const inst = state.design.sheets.find((s) => s.parent === cur && s.sheetNode === node);
    const area = (x1 - x0) * (y1 - y0);
    if (inst && (!best || area < best.area)) best = { inst, area };
  }
  return best?.inst;
}

/** 選取的節點若是階層圖紙，回傳對應的子圖紙實例。 */
export function childSheetOf(state: ProjectState, node: SList | undefined): SheetInst | undefined {
  if (!node || node.head !== 'sheet') return undefined;
  return state.design.sheets.find((s) => s.parent === state.current && s.sheetNode === node);
}

/** 圖紙導覽歷史（KiCad 的 Navigate Back／Forward）。 */
export class SheetHistory {
  private back: number[] = [];
  private fwd: number[] = [];
  /** 從 `from` 前往其他圖紙時記錄。 */
  visit(from: number): void {
    this.back.push(from);
    this.fwd = [];
  }
  canBack(): boolean {
    return this.back.length > 0;
  }
  canForward(): boolean {
    return this.fwd.length > 0;
  }
  /** 回到上一張；回傳目標索引。 */
  goBack(cur: number): number | undefined {
    const t = this.back.pop();
    if (t !== undefined) this.fwd.push(cur);
    return t;
  }
  goForward(cur: number): number | undefined {
    const t = this.fwd.pop();
    if (t !== undefined) this.back.push(cur);
    return t;
  }
  /** 階層重建後，丟掉已不存在的索引。 */
  clamp(n: number): void {
    this.back = this.back.filter((i) => i < n);
    this.fwd = this.fwd.filter((i) => i < n);
  }
}

export function nodeBounds(scene: Scene, node: SList): { minX: number; minY: number; maxX: number; maxY: number } | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const p of scene.prims) {
    if (p.src !== node) continue;
    if (p.t === 'poly') p.pts.forEach((q) => add(q.x, q.y));
    else if (p.t === 'circle') {
      add(p.c.x - p.r, p.c.y - p.r);
      add(p.c.x + p.r, p.c.y + p.r);
    } else add(p.at.x, p.at.y);
  }
  if (minX > maxX) {
    const a = getAt(node);
    return { minX: a.x - 5, minY: a.y - 5, maxX: a.x + 5, maxY: a.y + 5 };
  }
  return { minX, minY, maxX, maxY };
}

// ───────────── 工具互動 ─────────────

export type ToolId =
  | 'select' | 'wire' | 'bus' | 'label' | 'global' | 'hier' | 'directive' | 'power' | 'noconnect' | 'junction' | 'text' | 'sheet' | 'symbol' | 'busentry'
  | 'gline' | 'rect' | 'circle' | 'arc' | 'bezier' | 'textbox' | 'table' | 'image' | 'rulearea';

/** 圖形工具（Place → Draw …）完成一個圖形需要的點數（KiCad 的互動：矩形兩角、圓心與半徑、弧的起點終點與位置、曲線的起點終點與兩個控制點）。 */
export const SHAPE_POINTS: Partial<Record<ToolId, number>> = { rect: 2, circle: 2, arc: 3, bezier: 4, textbox: 2, table: 2 };

/** KiCad 表格的預設格子大小（mm）：900 × 100 mil。 */
export const TABLE_CELL = { w: 22.86, h: 2.54 };

/** Draw Tables 拉出的欄列數（KiCad：依拉出的大小除以預設格子，至少 1）。 */
export function tableDims(a: Vec2, b: Vec2): { cols: number; rows: number } {
  return { cols: Math.max(1, Math.round(Math.abs(b.x - a.x) / TABLE_CELL.w)), rows: Math.max(1, Math.round(Math.abs(b.y - a.y) / TABLE_CELL.h)) };
}

/**
 * 弧的中點：起點 `s`、終點 `e` 與游標 `c` 三點決定的圓上，位於 s→e 中垂線、與 `c` 同側的點。
 * 三點共線（或游標還沒離開弦）時用 KiCad 的預設：90° 的弧，往 s→e 的左邊（畫面上）凸出。
 */
export function arcMid(s: Vec2, e: Vec2, c: Vec2): Vec2 {
  const m = { x: (s.x + e.x) / 2, y: (s.y + e.y) / 2 };
  const d = { x: e.x - s.x, y: e.y - s.y };
  const len = Math.hypot(d.x, d.y);
  if (len === 0) return m;
  const nrm = { x: d.y / len, y: -d.x / len };
  const cross = d.x * (c.y - s.y) - d.y * (c.x - s.x);
  if (Math.abs(cross) < 1e-9) {
    const h = (len / 2) * (1 - Math.SQRT1_2) / Math.SQRT1_2;
    return { x: m.x + nrm.x * h, y: m.y + nrm.y * h };
  }
  // 外接圓圓心
  const ax = s.x, ay = s.y, bx = e.x, by = e.y, cx = c.x, cy = c.y;
  const D = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / D;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / D;
  const r = Math.hypot(ax - ux, ay - uy);
  const side = Math.sign((c.x - m.x) * nrm.x + (c.y - m.y) * nrm.y) || 1;
  // 中垂線（m + t·nrm）與圓的交點中，位於游標那一側的
  const off = { x: m.x - ux, y: m.y - uy };
  const bq = off.x * nrm.x + off.y * nrm.y;
  const cq = off.x * off.x + off.y * off.y - r * r;
  const disc = Math.sqrt(Math.max(0, bq * bq - cq));
  const t = side > 0 ? -bq + disc : -bq - disc;
  return { x: m.x + nrm.x * t, y: m.y + nrm.y * t };
}

export interface ToolParams {
  text: string;
  shape: LabelShape;
  powerName: string;
  /**
   * 要放置的符號（Choose Symbol／Choose Power Symbol 選的）。`reference`：放置同一個符號的其他單元時沿用的編號；
   * `once`：放一個後回到選取工具（KiCad 的 Place unit）；`units`、`allUnits`：Place all units 時依序放下每個單元；
   * `repeat`：Place repeated copies（從 `firstUnit` 重新開始）。三者都不是時放一個後清除，下次點擊重新開選擇器。
   */
  symbol?: { libId: string; libSymbol?: SList; unit?: number; reference?: string; once?: boolean; units?: number; allUnits?: boolean; repeat?: boolean; firstUnit?: number };
  sheetName: string;
  sheetFile: string;
  /**
   * Place as sheet（設計區塊，rec-sdb1 sheet）：畫好的圖紙的子圖用區塊的內容（blockSheetDoc），圖紙包成連結到區塊的
   * 群組（`group`）。放下一張後清除並回到選取，`done` 在放下（true）或取消（false）後呼叫。
   */
  sheetBlock?: { text: string; group?: { name: string; libId: string }; done: (placed: boolean) => void };
}

/** 目前選到的（節點、所在圖紙）。 */
export interface Picked {
  node: SList;
  inst: SheetInst;
}

/**
 * 互動控制：把世界座標的點擊、移動轉成對 `SchEditor` 的操作。
 * 每次改變文件後呼叫 `onChange`（呼叫端重畫與重建連通圖）。
 */
export class Interaction {
  tool: ToolId = 'select';
  params: ToolParams = { text: 'NET', shape: 'bidirectional', powerName: 'GND', sheetName: 'Sheet', sheetFile: 'sheet.kicad_sch' };
  readonly selection = new Selection<SList>();
  /** 畫線中的點（世界座標，已吸附）。 */
  path: Vec2[] = [];
  /** 工具的預覽點（游標）。 */
  cursor: Vec2 = { x: 0, y: 0 };
  private sheetCorner?: Vec2;
  /** 圖形工具已點下的點（矩形、圓、弧、曲線、文字框、表格）。 */
  shapePts: Vec2[] = [];
  /** Place Images 要放的圖（base64 PNG）。 */
  image?: string;
  /**
   * 移動中的選取物件：`sticky` 是 KiCad 的 Move（M）／Drag（G）——物件跟著游標，按一下放下、Esc 取消；
   * 否則是按住滑鼠拖曳。`mode` 'drag' 時符號拉伸接上的導線，'move' 時不拉伸。`undoOnCancel`：取消時復原
   * （Duplicate、Paste 後的移動，取消就不留下複本）。
   */
  private drag?: { from: Vec2; moved: boolean; sticky?: boolean; mode: 'move' | 'drag'; undoOnCancel?: boolean; onEnd?: (committed: boolean) => void };
  /** 目前移動的方式（沒有在移動時 undefined）。 */
  get movingMode(): 'move' | 'drag' | undefined {
    return this.drag?.mode;
  }
  /** 拖曳中的位移（預覽用）。 */
  dragOffset: Vec2 = { x: 0, y: 0 };
  /** 吸附格點（mm）；KiCad 原理圖預設 50 mil。 */
  grid = GRID;
  /** Grid Overrides（Preferences › Grids）：覆寫開啟時回傳設定；沒有則一律使用 `grid`。 */
  gridOverrides?: () => GridPrefs | undefined;
  /** Display Options › Snap to grid：false 時完全不吸附。 */
  snapEnabled: () => boolean = () => true;
  /** Editing Options › Defaults for New Objects：新圖紙的邊框與背景色（`#rrggbb`，空字串＝無）。 */
  sheetColors: () => { border: string; background: string } = () => ({ border: '', background: '' });
  /** Editing Options › Mouse drag performs Drag (G) operation。 */
  dragMode: () => 'move' | 'drag' = () => 'drag';
  /** Editing Options › Automatically annotate symbols：放下符號後立刻編號。 */
  autoAnnotate: () => boolean = () => false;
  /** Editing Options › Line drawing mode：free＝任意角度、90＝水平／垂直、45＝再加 45 度。 */
  lineMode: () => 'free' | '90' | '45' = () => '90';

  constructor(
    readonly state: ProjectState,
    private onChange: () => void,
  ) {}

  /** 放下選好的符號，再依 Place all units／Place repeated copies 決定下一個（KiCad 的 SCH_DRAWING_TOOLS::PlaceSymbol）。 */
  private placeChosen(p: Vec2): void {
    const prm = this.params;
    const s = prm.symbol!;
    const n = this.ed().placeSymbol({ libId: s.libId, libSymbol: s.libSymbol, at: p, unit: s.unit, reference: s.reference });
    if (this.autoAnnotate()) this.annotateNew(n);
    const unit = s.unit ?? 1;
    if (s.once) {
      prm.symbol = undefined;
      this.tool = 'select';
    } else if (s.allUnits && unit < (s.units ?? 1)) {
      s.unit = unit + 1;
      s.reference = n.children('property').find((x) => x.argText(0) === 'Reference')?.argText(1);
    } else if (s.repeat) {
      s.unit = s.firstUnit;
      s.reference = undefined;
    } else if (s.allUnits !== undefined || s.repeat !== undefined) prm.symbol = undefined;
    this.selection.select(n);
    this.changed();
  }

  /** 只替剛放下的符號編號（其餘已有編號的不動）。 */
  private annotateNew(node: SList): void {
    const changes = planAnnotation(this.state.design, { scope: 'sheet', sheet: this.state.current, mode: 'incremental' }).filter((c) => c.node === node);
    if (changes.length) applyAnnotation(changes, this.state.editorOfDoc);
  }

  private ed(): SchEditor {
    return this.state.editorFor();
  }

  setTool(t: ToolId): void {
    this.cancel();
    // 離開圖紙工具時放棄還沒畫的 Place as sheet
    const blk = this.params.sheetBlock;
    if (blk && t !== 'sheet') {
      this.params.sheetBlock = undefined;
      blk.done(false);
    }
    this.image = undefined;
    this.tool = t;
  }

  /** 取消進行中的繪製或移動。 */
  cancel(): void {
    const undo = this.drag?.sticky && this.drag.undoOnCancel;
    const onEnd = this.drag?.sticky ? this.drag.onEnd : undefined;
    this.path = [];
    this.shapePts = [];
    this.sheetCorner = undefined;
    this.drag = undefined;
    this.dragOffset = { x: 0, y: 0 };
    if (undo) this.undo();
    onEnd?.(false);
  }

  /** 沒有進行中的繪製、放置或移動（可以安全地自動儲存）。 */
  get idle(): boolean {
    return this.tool === 'select' && !this.path.length && !this.shapePts.length && !this.drag && !this.sheetCorner;
  }

  /** 階層圖紙工具已點下第一個角（下一點完成外框）。 */
  get drawingSheet(): boolean {
    return this.tool === 'sheet' && !!this.sheetCorner;
  }

  /** 圖形工具的下一點會完成圖形（文字框、表格完成後要開屬性對話框）。 */
  get shapeCompletes(): boolean {
    const need = SHAPE_POINTS[this.tool];
    return need !== undefined && this.shapePts.length === need - 1;
  }

  /** 是否在 Move／Drag（物件跟著游標）中。 */
  get moving(): boolean {
    return !!this.drag?.sticky;
  }

  /**
   * KiCad 的 Move（M）／Drag（G）：選取物件從 `from` 跟著游標移動，`commitMove`（點一下）放下。
   * `onEnd` 在放下（true）或取消（false）後呼叫（放置設計區塊）。
   */
  startMove(from: Vec2, mode: 'move' | 'drag', opts: { undoOnCancel?: boolean; onEnd?: (committed: boolean) => void } = {}): void {
    if (this.selection.size === 0) return;
    this.tool = 'select';
    this.path = [];
    this.drag = { from, moved: false, sticky: true, mode, undoOnCancel: opts.undoOnCancel, onEnd: opts.onEnd };
    this.dragOffset = { x: 0, y: 0 };
  }

  commitMove(): void {
    const d = this.drag;
    if (!d?.sticky) return;
    const off = this.dragOffset;
    this.drag = undefined;
    this.dragOffset = { x: 0, y: 0 };
    if (off.x !== 0 || off.y !== 0) this.moveSelection(off.x, off.y, d.mode);
    else if (d.undoOnCancel) this.onChange();
    d.onEnd?.(true);
  }

  /** 目前工具使用的格點：開啟覆寫時，依工具類別取連接物件／導線／文字／圖形的覆寫格點。 */
  /** 畫線時從 `from` 走到 `to` 經過的點（含 `to`），依畫線模式補折點。 */
  route(from: Vec2, to: Vec2): Vec2[] {
    const mode = this.lineMode();
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    if (mode === 'free' || dx === 0 || dy === 0) return [to];
    if (mode === '90') return [{ x: to.x, y: from.y }, to];
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.abs(ax - ay) < 1e-6) return [to];
    const d = Math.min(ax, ay);
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    // 先走直線的部分，最後 45 度斜線進到終點
    const mid = ax > ay ? { x: from.x + sx * (ax - d), y: from.y } : { x: from.x, y: from.y + sy * (ay - d) };
    return [mid, to];
  }

  /** 工具預覽用：已點下的點加上游標的路徑（含折點）。 */
  previewPath(): Vec2[] {
    const last = this.path[this.path.length - 1];
    return last ? [...this.path, ...this.route(last, this.cursor)] : [];
  }

  snapStep(): number {
    return this.snapGrid();
  }

  private snapGrid(): number {
    if (!this.snapEnabled()) return 0;
    const o = this.gridOverrides?.();
    if (!o) return this.grid;
    const kind: OverrideKey | undefined =
      this.tool === 'wire' || this.tool === 'bus' ? 'wires'
      : this.tool === 'label' || this.tool === 'global' || this.tool === 'hier' || this.tool === 'directive' || this.tool === 'text' ? 'text'
      : this.tool === 'gline' || this.tool === 'rulearea' || this.tool === 'rect' || this.tool === 'circle' || this.tool === 'arc' || this.tool === 'bezier' || this.tool === 'textbox' || this.tool === 'table' || this.tool === 'image' ? 'graphics'
      : this.tool === 'select' ? (this.drag ? 'connected' : undefined)
      : 'connected';
    return (kind && overrideFor(o, kind)) || this.grid;
  }

  move(world: Vec2): void {
    this.cursor = snapPoint(world, this.snapGrid());
    if (this.drag) {
      this.drag.moved = true;
      this.dragOffset = { x: snapTo(world.x - this.drag.from.x, this.snapGrid()), y: snapTo(world.y - this.drag.from.y, this.snapGrid()) };
    }
  }

  /**
   * Editing Options › Automatically start wires on unconnected pins：在選取工具中點到符號未接線的腳位端點時，
   * 切到導線工具並以該腳位為起點。回傳是否開始了導線。
   */
  startWireAtPin(world: Vec2): boolean {
    if (this.tool !== 'select' || this.drag) return false;
    const doc = this.state.current.doc;
    const ends = doc.wires().flatMap((w) => readPts(w.child('pts')));
    const near = (a: Vec2, b: Vec2, r: number): boolean => Math.hypot(a.x - b.x, a.y - b.y) <= r;
    for (const node of doc.symbolNodes()) {
      for (const pin of symbolPinPositions(doc, node)) {
        if (!near(world, pin.at, 0.8) || ends.some((e) => near(e, pin.at, 1e-3))) continue;
        this.setTool('wire');
        this.path = [{ ...pin.at }];
        this.cursor = { ...pin.at };
        return true;
      }
    }
    return false;
  }

  /** 左鍵按下。`hit` 是點擊位置命中的節點（選取工具用）。 */
  down(world: Vec2, hit: SList | undefined, mods: { shift?: boolean; noDrag?: boolean } = {}): void {
    const p = snapPoint(world, this.snapGrid());
    this.cursor = p;
    if (this.tool !== 'select') return;
    if (this.drag?.sticky) return this.commitMove();
    if (hit) {
      // 點群組的成員選到整個群組（推定同 PCB 的 rec-pcb29 grpsel；rec-sdb1 place：放好的區塊整組移動）
      const unit = pickUnit(this.ed().doc.root, hit);
      if (mods.shift) {
        if (unit.every((n) => this.selection.has(n))) this.selection.remove(...unit);
        else this.selection.add(...unit);
      } else if (!this.selection.has(hit)) this.selection.replace(unit);
      if (!mods.noDrag) this.drag = { from: world, moved: false, mode: this.dragMode() };
    } else if (!mods.shift) this.selection.clear();
  }

  /** 左鍵放開：選取工具結束拖曳（有位移就移動選取物件）。 */
  up(): void {
    if (this.tool !== 'select' || !this.drag || this.drag.sticky) return;
    const off = this.dragOffset;
    const moved = this.drag.moved && (off.x !== 0 || off.y !== 0);
    this.drag = undefined;
    this.dragOffset = { x: 0, y: 0 };
    if (!moved) return;
    this.moveSelection(off.x, off.y);
  }

  /** 移動選取物件：`mode` 'drag'（預設，KiCad 的 Drag）時符號拉伸接上的導線；'move'（KiCad 的 Move）全部直接平移。 */
  moveSelection(dx: number, dy: number, mode: 'move' | 'drag' = 'drag'): void {
    const items = this.topItems();
    if (items.length === 0) return;
    const ed = this.ed();
    ed.tx('move', () => {
      const symbols = mode === 'drag' ? items.filter((n) => n.head === 'symbol') : [];
      const rest = items.filter((n) => !symbols.includes(n));
      if (symbols.length > 0) ed.drag(symbols, dx, dy);
      if (rest.length > 0) ed.move(rest, dx, dy);
      if (ed.autoJunction) ed.updateJunctions({ remove: false });
    });
    this.changed();
  }

  /** 最後放置的物件（Ins＝Repeat Last Item 的來源）。 */
  lastPlaced?: SList;

  /** 執行 `fn`，把它新加進文件的頂層物件記為最後放置的。 */
  private tracking(fn: () => void): void {
    const items = this.ed().doc.root.items;
    const before = new Set<unknown>(items);
    fn();
    for (let i = items.length - 1; i >= 0; i--) {
      const n = items[i];
      if (n instanceof SList && !before.has(n) && n.head !== 'sheet') {
        this.lastPlaced = n;
        break;
      }
    }
  }

  /**
   * Repeat Last Item（Ins）：複製最後放置的物件，位移 `dx`、`dy`（mm），標籤文字尾端的數字加 `inc`。
   * 複本成為新的最後放置的物件並被選取；沒有可重複的物件時回傳 undefined。
   */
  repeatLast(dx: number, dy: number, inc: number): SList | undefined {
    const last = this.lastPlaced;
    if (!last || !this.ed().doc.root.items.includes(last)) return undefined;
    const ed = this.ed();
    const copy = ed.tx('repeat last item', () => {
      const [c] = ed.duplicate([last]);
      if (!c) return undefined;
      if (dx !== 0 || dy !== 0) ed.ed.move([c], dx, dy);
      const text = c.items[1];
      if (['label', 'global_label', 'hierarchical_label', 'text'].includes(c.head) && typeof text === 'string') {
        const next = incrementLabel(text, inc);
        if (next !== text) ed.ed.edit('increment label', c, () => (c.items[1] = next));
      }
      return c;
    });
    if (!copy) return undefined;
    this.lastPlaced = copy;
    this.selection.select(copy);
    this.changed();
    return copy;
  }

  /** 點擊（工具放置）。選取工具不處理（見 `down`）。 */
  click(world: Vec2): void {
    if (this.tool === 'select') return this.clickTool(world);
    this.tracking(() => this.clickTool(world));
  }

  private clickTool(world: Vec2): void {
    const p = snapPoint(world, this.snapGrid());
    this.cursor = p;
    const ed = this.ed();
    const prm = this.params;
    switch (this.tool) {
      case 'wire':
      case 'bus':
      case 'rulearea':
      case 'gline': {
        const last = this.path[this.path.length - 1];
        if (last && last.x === p.x && last.y === p.y) return this.finish();
        // 規則區域：點回第一點就封閉並完成（至少三個點）
        const first = this.path[0];
        if (this.tool === 'rulearea' && this.path.length >= 3 && first && first.x === p.x && first.y === p.y) return this.finish();
        if (last) this.path.push(...this.route(last, p));
        else this.path.push(p);
        break;
      }
      case 'label':
        ed.addLabel({ kind: 'local', text: prm.text, at: p });
        this.changed();
        break;
      case 'global':
        ed.addLabel({ kind: 'global', text: prm.text, at: p, shape: prm.shape });
        this.changed();
        break;
      case 'hier':
        ed.addLabel({ kind: 'hierarchical', text: prm.text, at: p, shape: prm.shape });
        this.changed();
        break;
      case 'directive':
        ed.addLabel({ kind: 'netclass', text: prm.text, at: p, netclass: prm.text });
        this.changed();
        break;
      case 'power':
        if (prm.symbol) this.placeChosen(p);
        else {
          ed.addPower(prm.powerName, p, prm.powerName === 'PWR_FLAG' ? { style: 'flag' } : {});
          this.changed();
        }
        break;
      case 'noconnect':
        ed.addNoConnect(p);
        this.changed();
        break;
      case 'junction':
        ed.addJunction(p);
        this.changed();
        break;
      case 'text':
        ed.addText(prm.text, p);
        this.changed();
        break;
      case 'busentry':
        ed.addBusEntry(p);
        this.changed();
        break;
      case 'symbol':
        if (prm.symbol) this.placeChosen(p);
        break;
      case 'rect':
      case 'circle':
      case 'arc':
      case 'bezier':
      case 'textbox':
      case 'table': {
        const last = this.shapePts[this.shapePts.length - 1];
        // 第二點與第一點相同時不算（KiCad：零大小的圖形不建立）
        if (last && last.x === p.x && last.y === p.y && this.tool !== 'bezier') break;
        this.shapePts.push(p);
        if (this.shapePts.length < SHAPE_POINTS[this.tool]!) break;
        const n = this.createShape(this.tool, this.shapePts);
        this.shapePts = [];
        if (n) this.selection.select(n);
        this.changed();
        break;
      }
      case 'image':
        if (this.image) {
          const n = ed.addImage(p, this.image);
          this.image = undefined;
          this.tool = 'select';
          this.selection.select(n);
          this.changed();
        }
        break;
      case 'sheet':
        if (!this.sheetCorner) this.sheetCorner = p;
        else {
          const a = this.sheetCorner;
          this.sheetCorner = undefined;
          const at = { x: Math.min(a.x, p.x), y: Math.min(a.y, p.y) };
          const size = { x: Math.max(Math.abs(p.x - a.x), 10.16), y: Math.max(Math.abs(p.y - a.y), 5.08) };
          const colors = this.sheetColors();
          const blk = prm.sheetBlock;
          prm.sheetBlock = undefined;
          ed.tx(blk ? 'Place Design Block' : 'add sheet', () => {
            const r = ed.addSheet({ name: prm.sheetName, file: prm.sheetFile, at, size, createChild: !this.state.byFile.has(prm.sheetFile), border: rgbaOf(colors.border), background: rgbaOf(colors.background) });
            if (r.child) this.state.registerChild(prm.sheetFile, blk ? blockSheetDoc(blk.text, ed.projectName, `${ed.instancePath.replace(/\/$/, '')}/${r.node.text('uuid') ?? ''}`) : r.child);
            if (blk?.group) ed.linkSelectionToBlock([r.node], blk.group.name, blk.group.libId);
            this.selection.select(r.node);
          });
          this.changed();
          if (blk) {
            this.setTool('select');
            blk.done(true);
          }
        }
        break;
      default:
    }
  }

  /** 依點建立圖形（`pts` 的數量為 SHAPE_POINTS）。 */
  private createShape(tool: ToolId, pts: readonly Vec2[]): SList | undefined {
    const ed = this.ed();
    const [a, b, c, d] = pts as [Vec2, Vec2, Vec2, Vec2];
    const tl = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) };
    switch (tool) {
      case 'rect':
        return ed.addRectangle(a, b);
      case 'circle':
        return ed.addCircle(a, Math.hypot(b.x - a.x, b.y - a.y));
      case 'arc':
        return ed.addArc(a, arcMid(a, b, c), b);
      case 'bezier':
        // 點擊順序：起點、終點、第一控制點、第二控制點；檔案存 起點、控制點 1、控制點 2、終點
        return ed.addBezier([a, c, d, b]);
      case 'textbox':
        return ed.addTextBox('', tl, { x: Math.abs(b.x - a.x), y: Math.abs(b.y - a.y) });
      case 'table': {
        const { cols, rows } = tableDims(a, b);
        return ed.addTable(tl, Array<number>(cols).fill(TABLE_CELL.w), Array<number>(rows).fill(TABLE_CELL.h));
      }
      default:
        return undefined;
    }
  }

  /** 圖形工具的預覽：已點下的點加上游標（給畫布畫橡皮筋用）。 */
  previewPts(): Vec2[] {
    return SHAPE_POINTS[this.tool] !== undefined && this.shapePts.length > 0 ? [...this.shapePts, this.cursor] : [];
  }

  /** 結束畫線（雙擊、Enter）。 */
  finish(): void {
    this.tracking(() => this.finishPath());
  }

  private finishPath(): void {
    if (this.tool === 'rulearea') {
      if (this.path.length >= 3) {
        const n = this.ed().addRuleArea(this.path, { ortho: false });
        if (n) this.changed();
      }
      this.path = [];
      return;
    }
    if ((this.tool === 'wire' || this.tool === 'bus' || this.tool === 'gline') && this.path.length >= 2) {
      const ed = this.ed();
      if (this.tool === 'wire') ed.addWirePath(this.path, { ortho: false });
      else if (this.tool === 'gline') ed.addLinePath(this.path, { ortho: false });
      else ed.addBusPath(this.path, { ortho: false });
      this.path = [];
      this.changed();
    } else this.path = [];
  }

  /** 選取中的表格儲存格換成所屬的表格（移動、旋轉、鏡射、複製是對整張表格作用，KiCad 實測）。 */
  topItems(): SList[] {
    return tableOwners(this.ed().doc.root, this.selection.items());
  }

  /**
   * Delete／Cut：選取的儲存格只清掉文字（儲存格留著，KiCad 實測），其他物件刪除。
   * 整張表格被選取（或其他物件）時照常刪除。
   */
  deleteSelection(): void {
    const items = this.selection.items();
    if (items.length === 0) return;
    const cells = items.filter((n) => n.head === 'table_cell');
    const rest = items.filter((n) => n.head !== 'table_cell');
    const ed = this.ed();
    ed.tx('delete', () => {
      if (cells.length > 0) ed.ed.edit('clear cells', tableOwners(ed.doc.root, cells), () => cells.forEach((c) => (c.items[1] = '')));
      if (rest.length > 0) ed.delete(rest);
    });
    this.selection.clear();
    this.changed();
  }

  rotateSelection(deg = 90): void {
    const items = this.topItems();
    if (items.length === 0) return;
    this.ed().rotate(items, deg);
    this.changed();
  }

  mirrorSelection(axis: 'x' | 'y'): void {
    const items = this.topItems();
    if (items.length === 0) return;
    this.ed().mirror(items, axis);
    this.changed();
  }

  /** 編輯屬性面板的欄位：`文字` 改標籤／文字內容，其他是欄位名稱。 */
  setField(node: SList, name: string, value: string): void {
    if (name === '文字') this.ed().setText(node, value);
    else this.ed().setProperty(node, name, value);
    this.changed();
  }

  /** 復原／重做目前圖紙的文件。 */
  /** 工具進行中（已點下的線段頂點、圖形的點、圖紙的第一個角）的復原：先退掉最後一點，沒有點了才復原文件。 */
  private undoPending(): boolean {
    if (this.path.length > 0) this.path.pop();
    else if (this.shapePts.length > 0) this.shapePts.pop();
    else if (this.sheetCorner) this.sheetCorner = undefined;
    else return false;
    this.onChange();
    return true;
  }

  undo(): boolean {
    if (this.undoPending()) return true;
    const ok = this.ed().undo();
    if (ok) this.changed(true);
    return ok;
  }

  redo(): boolean {
    const ok = this.ed().redo();
    if (ok) this.changed(true);
    return ok;
  }

  private changed(prune = false): void {
    if (prune) this.selection.clear();
    this.state.rebuild();
    this.onChange();
  }

  /** 供外部（對話框的結果）通知變更。 */
  notify(): void {
    this.changed();
  }
}

// ───────────── 右鍵選單 ─────────────

/** 符號的單元數與是否有替代外形（De Morgan）：依 `lib_symbols` 的子符號 `名稱_單元_外形` 與 `(body_styles …)`。 */
export function symbolUnits(doc: SchematicDoc, node: SList): { units: number; alternate: boolean } {
  const def = doc.libSymbolNode(node.text('lib_name') ?? node.text('lib_id') ?? '');
  if (!def) return { units: 1, alternate: false };
  let units = 1;
  let alternate = false;
  for (const sub of def.children('symbol')) {
    const m = /_(\d+)_(\d+)$/.exec(sub.argText(0) ?? '');
    if (!m) continue;
    units = Math.max(units, Number(m[1]));
    if (Number(m[2]) > 1) alternate = true;
  }
  const bs = def.child('body_styles');
  if (bs && bs.length > 1) alternate = true;
  return { units, alternate };
}

/** 符號目前的外形（1：Standard，2：Alternate）。 */
export const bodyStyleOf = (node: SList): number => (node.child('body_style') ? node.num('body_style', 1) : node.num('convert', 1));

/** 與 `node` 同編號、同符號的單元中，整份設計已放置的單元（KiCad 的「(already placed)」）。 */
export function placedUnits(state: ProjectState, sheet: SheetInst, node: SList): Set<number> {
  const libId = node.text('lib_id');
  const refOf = (n: SList, path: string): string => n.child('instances')?.children('project').flatMap((p) => p.children('path')).find((pa) => pa.argText(0) === path)?.text('reference') ?? n.children('property').find((p) => p.argText(0) === 'Reference')?.argText(1) ?? '';
  const ref = refOf(node, sheet.instancePath);
  const out = new Set<number>([node.num('unit', 1)]);
  if (!ref || ref.endsWith('?')) return out;
  for (const sh of state.design.sheets) {
    for (const n of sh.doc.symbolNodes()) {
      if (n.text('lib_id') === libId && refOf(n, sh.instancePath) === ref) out.add(n.num('unit', 1));
    }
  }
  return out;
}

/** 命中的是表格時，改成游標下的儲存格（KiCad 點表格選到的是儲存格）；點不到格子就維持表格。 */
export function cellForHit(hit: SList | undefined, w: Vec2): SList | undefined {
  return hit?.head === 'table' ? (cellAt(hit, w) ?? hit) : hit;
}

/** 選取全是表格儲存格時的右鍵選單種類：單格、已合併的單格、多格（KiCad 10.0.8 的三種選單）；其他回傳 null。 */
export function tableContextKind(items: readonly SList[]): SchContextKind | null {
  if (items.length === 0 || !items.every((n) => n.head === 'table_cell')) return null;
  if (items.length > 1) return 'table-cells';
  const span = items[0]!.child('span');
  return span && (span.argNum(0) > 1 || span.argNum(1) > 1) ? 'table-merged-cell' : 'table-cell';
}

/** 點選的單位：物件所在最外層群組的全部成員；不在群組裡時只有物件本身。 */
export function pickUnit(root: SList, hit: SList): SList[] {
  if (!root.children('group').length) return [hit];
  const idx = groupIndex(root);
  const g = selectableGroupOf(idx, hit);
  return g ? groupLeaves(idx, g) : [hit];
}

/** 選取裡整組選到的最外層群組（成員全部在選取裡）。 */
export function selectedGroups(root: SList, items: readonly SList[]): SList[] {
  const groups = root.children('group');
  if (!groups.length || !items.length) return [];
  const idx = groupIndex(root);
  const sel = new Set(items);
  return groups.filter((g) => !idx.parentOf.has(g.text('uuid') ?? '') && groupMembers(g).length > 0 && groupLeaves(idx, g).every((n) => sel.has(n)));
}

/** 選取的頂層物件：整組選到的群組換成群組本身（Save Selection as Design Block：選了群組時不再包一層，rec-sdb1 blk2）。 */
export function selectionTops(root: SList, items: readonly SList[]): SList[] {
  const groups = selectedGroups(root, items);
  if (!groups.length) return [...items];
  const idx = groupIndex(root);
  const inGroup = new Set(groups.flatMap((g) => groupLeaves(idx, g)));
  return [...groups, ...items.filter((n) => !inGroup.has(n))];
}

/** 物件的右鍵選單種類（kicad-ui 的 SchContextKind）；沒有記錄的物件回傳 null（用各物件選單的共同項目）。 */
export function contextKindOf(doc: SchematicDoc, node: SList): SchContextKind | null {
  switch (node.head) {
    case 'symbol': {
      const def = doc.libSymbolNode(node.text('lib_name') ?? node.text('lib_id') ?? '');
      if (def?.has('power') || (node.text('lib_id') ?? '').startsWith('power:')) return 'power-symbol';
      const u = symbolUnits(doc, node);
      return u.units > 1 || u.alternate ? 'multi-unit-symbol' : 'symbol';
    }
    case 'wire':
      return 'wire';
    case 'bus':
      return 'bus';
    case 'junction':
      return 'junction';
    case 'no_connect':
      return 'no-connect';
    case 'label':
      return 'label';
    case 'global_label':
      return 'global-label';
    case 'hierarchical_label':
      return 'hierarchical-label';
    case 'netclass_flag':
    case 'directive_label':
      return 'directive-label';
    case 'text':
      return 'text';
    case 'sheet':
      return 'sheet';
    case 'table':
      return 'table';
    default:
      return null;
  }
}

// ───────────── 屬性面板 ─────────────

export interface PropRow {
  name: string;
  value: string;
  editable: boolean;
}

export interface PropInfo {
  title: string;
  rows: PropRow[];
}

/** 選取節點的屬性列表（符號欄位、標籤文字、導線座標…）。 */
export function describeProps(node: SList): PropInfo {
  const at = getAt(node);
  switch (node.head) {
    case 'symbol':
      return {
        title: `符號 ${node.text('lib_id') ?? ''}`,
        rows: [
          ...node.children('property').map((p) => ({ name: p.argText(0) ?? '', value: p.argText(1) ?? '', editable: true })),
          { name: 'unit', value: String(node.num('unit', 1)), editable: false },
          { name: '位置', value: `${at.x}, ${at.y}  ${at.angle}°`, editable: false },
        ],
      };
    case 'label':
    case 'global_label':
    case 'hierarchical_label':
      return { title: { label: '區域標籤', global_label: '全域標籤', hierarchical_label: '階層標籤' }[node.head]!, rows: [{ name: '文字', value: node.argText(0) ?? '', editable: true }, { name: '形狀', value: node.text('shape') ?? '', editable: false }, { name: '位置', value: `${at.x}, ${at.y}  ${at.angle}°`, editable: false }] };
    case 'text':
    case 'text_box':
      return { title: '文字', rows: [{ name: '文字', value: node.argText(0) ?? '', editable: true }, { name: '位置', value: `${at.x}, ${at.y}`, editable: false }] };
    case 'wire':
    case 'bus': {
      const p = readPts(node.child('pts'));
      return { title: node.head === 'wire' ? '導線' : '匯流排', rows: [{ name: '起點', value: p[0] ? `${p[0].x}, ${p[0].y}` : '', editable: false }, { name: '終點', value: p[1] ? `${p[1].x}, ${p[1].y}` : '', editable: false }] };
    }
    case 'sheet':
      return {
        title: '階層圖紙',
        rows: node.children('property').map((p) => ({ name: p.argText(0) ?? '', value: p.argText(1) ?? '', editable: true })).concat(node.children('pin').map((p) => ({ name: `腳位 ${p.argText(0) ?? ''}`, value: p.argText(1) ?? '', editable: false }))),
      };
    default:
      return { title: node.head, rows: [{ name: '位置', value: `${at.x}, ${at.y}`, editable: false }] };
  }
}

/** 「釐清選取」選單中的項目名稱。 */
export function clarifyLabel(node: SList): string {
  const prop = (n: string): string => node.children('property').find((p) => p.argText(0) === n)?.argText(1) ?? '';
  const kind: Record<string, string> = { wire: 'Wire', bus: 'Bus', bus_entry: 'Bus Entry', junction: 'Junction', no_connect: 'No Connect', label: 'Label', global_label: 'Global Label', hierarchical_label: 'Hierarchical Label', netclass_flag: 'Directive Label', directive_label: 'Directive Label', text: 'Text', text_box: 'Text Box', table: 'Table', image: 'Image', polyline: 'Graphic Line', rectangle: 'Rectangle', circle: 'Circle', arc: 'Arc', bezier: 'Bezier Curve', sheet: 'Hierarchical Sheet', symbol: 'Symbol' };
  const name = kind[node.head] ?? node.head;
  if (node.head === 'symbol') return `${name} ${prop('Reference')} [${prop('Value')}]`;
  if (node.head === 'sheet') return `${name} ${prop('Sheetname')}`;
  if (node.head.endsWith('label') || node.head === 'text' || node.head === 'text_box') return `${name} '${(node.argText(0) ?? '').split('\n')[0]}'`;
  if (node.head === 'wire' || node.head === 'bus') {
    const [a, b] = readPts(node.child('pts'));
    if (a && b) return `${name} (${a.x}, ${a.y}) – (${b.x}, ${b.y})`;
  }
  return name;
}

/** 取得符號的腳位座標（顯示腳位提示用）。 */
export function pinsOf(state: ProjectState, node: SList): { number: string; name: string; at: Vec2 }[] {
  return symbolPinPositions(state.current.doc, node).map((p) => ({ number: p.pin.number, name: p.pin.name, at: p.at }));
}

export { buildScene };
