// 佈線錄製的重播工具（16-0，測試專用，不打包進 App）：直接讀 KiCad 錄製腳本（scripts/kicad10-ui/dialogs/rec-*.sh）裡
// `run <名稱> '<步驟>'` 的步驟，在同一塊板上用我們的 RouteTool 照做一遍，再和 KiCad 存出的檔比對。
// 步驟和 pcbdraw-lib.sh 相同：start x y（移過去按 X）、move、glide（8 步）、click、dclick、key <xdotool 鍵名>；
// frame／shot／dlg 只截圖，略過；其他（menu、ctx、props…）不支援，丟出錯誤，讓測試知道那個實驗不能重播。
// 螢幕換算：板座標 (X, Y) → (660 + (X − 100)·28.3, 312 + (Y − 95)·28.3) 取整（awk 的 %d），再換回板座標吸附 0.5 mm 格點。
import { BoardDoc, EdaEditor, parse, serialize, type BoardShape, type SList, type Vec2 } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { DEFAULT_ROUTER_SETTINGS, placeViaOps, routeOps, RouteTool, selectedRoutePads, viaPlacement, type CustomTrackVia, type DiffPairSize, type RouterMode, type RouterSettings, type ViaType } from '../route-tool';
import { nextLayerPair, type LayerPair, type LayerPairPreset } from '../layer-pair';
import { netclassRules, nextCornerMode, routeItemsAt, RouteWorld, type TrackCornerMode } from '@webos/pcb-core';
import { breakPoint, breakTrackOps, expandConnection, fullTrackSelection, selectedCopper, unrouteSelection } from '../track-connect';
import { applyCleanupPlan, cleanupOptionsFrom, cleanupPlan, DEFAULT_CLEANUP, type CleanupOptions } from '../track-cleanup';
import { ShoveEngine, ShoveStack } from '../track-shove';
import { applyDrag, DragSession, dragStart, type DragMode } from '../track-drag';
import { applyTuneEdit, boardTiming, deletePatternEdit, isTuningPattern, patternHit, patternIndex, readPattern, regenerateEdit, SKEW_UNSET_MAX, stepTune, TUNE_TOLERANCE, tuneDefaults, TuneTool, type NetTiming, type TuneEdit, type TuneMode, type TuneSettings } from '../length-tune';

export const REC_DIR = new URL('../../../../scripts/kicad10-ui/dialogs/', import.meta.url).pathname;
export const ROUTE_FIXTURES = new URL('../../../packages/pcb-core/fixtures/route/', import.meta.url).pathname;

/** 錄製腳本裡的一個實驗：名稱、步驟，與 routedemo.py 的參數（rules、obst／quad／diff）。 */
export interface RecordedRun {
  script: string;
  name: string;
  steps: string[];
  prep: string[];
}

/** 單引號或雙引號括起來的參數（`'Highlight collisions' 'Allow DRC violations'`）。 */
function quoted(s: string): string[] {
  return [...s.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2] ?? '');
}

/** 依 ; 切開，引號裡的 ; 不切。 */
function splitStatements(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (const ch of line) {
    if (q) {
      if (ch === q) q = null;
      cur += ch;
    } else if (ch === "'" || ch === '"') {
      q = ch;
      cur += ch;
    } else if (ch === ';') {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * rec-pcb65 的 `$(cl 名稱 九個0/1)`：和腳本裡的 cl() 一樣展開成開對話框、設勾選框（opts）、Build Changes、Update PCB。
 */
function expandCleanup(steps: string): string {
  // rec-pcb67／68 的 `$(drag 鍵 x0 y0 x1 y1)`：移過去按鍵、滑過去、點擊固定、Esc
  steps = steps.replace(/\$\(drag (\S+) (\S+) (\S+) (\S+) (\S+)\)/g, (_, k: string, x0: string, y0: string, x1: string, y1: string) => `move ${x0} ${y0}; key ${k}; glide ${x0} ${y0} ${x1} ${y1}; frame mid; click ${x1} ${y1}; key Escape`);
  return steps.replace(/\$\(cl (\S+) ([01 ]+)\)/g, (_, n: string, f: string) => `menu 'Tools/Cleanup Tracks & Vias...'; dlg ${n}-0; opts ${f.trim()}; dlg ${n}-set; dlgclick 640 528; dlg ${n}-list; dlgclick 640 528; frame ${n}-after`);
}

/** 讀出錄製腳本的實驗（跟著前面的 PREP='…routedemo.py "…" 參數…' 或 `board 參數` 取 routedemo 的參數）。 */
export function recordedRuns(script: string): RecordedRun[] {
  const text = fs.readFileSync(path.join(REC_DIR, script), 'utf8');
  const runs: RecordedRun[] = [];
  let prep: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^PREP='python3 \/rec\/routedemo\.py "[^"]*"\s*(.*?)\s*>\/dev\/null'$/.exec(line) ?? /^PREP="python3 \/rec\/routedemo\.py \\"[^"]*\\"\s*(.*?)\s*>\/dev\/null"$/.exec(line);
    if (m) {
      prep = m[1]!.split(/\s+/).filter(Boolean);
      continue;
    }
    // rec-pcb75：`tuned [sed]` 是 KiCad 存的 pcb74 t30（base-tuned）；給了 sed 時是改過目標長度的 base-tuned-upd
    const tu = /^tuned(?:\s+'([^']*)')?$/.exec(line);
    if (tu) {
      prep = ['rules', 'tune', tu[1] ? 'tuned-upd' : 'tuned'];
      continue;
    }
    for (const st of splitStatements(line)) {
      // rec-pcb78：SEDPRO='…' SEDPCB='…' board …（產生之後再改專案檔或板子）
      const b = /^((?:SED(?:PRO|PCB)='[^']*'\s+)*)board(?:\s+(.*))?$/.exec(st);
      if (b) {
        prep = (b[2] ?? '').split(/\s+/).filter(Boolean);
        for (const m of (b[1] ?? '').matchAll(/SED(PRO|PCB)='([^']*)'/g)) if (m[2]) prep.push(`sed${m[1]!.toLowerCase()}=${m[2]}`);
        continue;
      }
      const r = /^run\s+(\S+)\s+(['"])([\s\S]*)\2$/.exec(st);
      if (r) runs.push({ script, name: r[1]!, steps: splitStatements(expandCleanup(r[3]!)), prep: [...prep] });
    }
  }
  return runs;
}

/**
 * routedemo 的板種類與專案檔：base[-種類][-zone].kicad_pcb 是 KiCad 存過的起點（zone：obst 加一塊覆銅，rec-pcb59），
 * rules[-種類].kicad_pro 是 rules 版的專案檔（rules-sizes：再加預定義線寬 0.25／0.5／0.8 與兩種過孔，rec-pcb62）；
 * quad six（rec-pcb63）是六層的 quad，起點板是 base-six.kicad_pcb（KiCad 開過、只按了 + 的 sixopen），專案檔同 quad。
 */
export function baseFiles(prep: readonly string[]): { board: string; project: string | null } {
  // routed（16-G，rec-pcb65）：先佈好四條的板；dirty 再加重複、短路、懸空…的走線（KiCad 開過存出的 brkv、cln）
  // routed drag（16-H，rec-pcb67／68）：N3 改走不和 N4 交叉的路（KiCad 開過、按 Esc 取消拖曳後存出的 desc）
  // shove（16-I，rec-pcb69／70）：stop 加焊盤 Y、noq 拿掉 Q、via=<y> 移過孔 V（routedemo 產生的板，比對只看走線與過孔）
  if (prep.includes('shove')) {
    const via = prep.find((a) => a.startsWith('via='))?.slice(4);
    return { board: path.join(ROUTE_FIXTURES, `base-shove${prep.includes('stop') ? '-stop' : ''}${prep.includes('noq') ? '-noq' : ''}${via ? `-via${via}` : ''}.kicad_pcb`), project: null };
  }
  if (prep.includes('tuned') || prep.includes('tuned-upd')) return { board: path.join(ROUTE_FIXTURES, prep.includes('tuned') ? 'base-tuned.kicad_pcb' : 'base-tuned-upd.kicad_pcb'), project: path.join(ROUTE_FIXTURES, 'rules-tune.kicad_pro') };
  if (prep.includes('routed')) return { board: path.join(ROUTE_FIXTURES, prep.includes('dirty') ? 'base-routed-dirty.kicad_pcb' : prep.includes('drag') ? 'base-routed-drag.kicad_pcb' : 'base-routed.kicad_pcb'), project: null };
  // tune tprof（16-M，rec-pcb80）：多了 L3 與調校設定檔 FAST（tpvia：再加過孔覆寫）
  if (prep.includes('tprof')) return { board: path.join(ROUTE_FIXTURES, 'base-tune-tprof.kicad_pcb'), project: path.join(ROUTE_FIXTURES, prep.includes('tpvia') ? 'rules-tune-tprof-via.kicad_pro' : 'rules-tune-tprof.kicad_pro') };
  const kind = prep.find((a) => a === 'obst' || a === 'quad' || a === 'diff' || a === 'tune');
  // rec-pcb78：網路類別的 diff_pair_gap 改 0.4（rules-tune-gap）、M_N 的線寬改 0.3（base-tune-skw）
  if (kind === 'tune' && prep.some((a) => a.startsWith('sedpro=') || a.startsWith('sedpcb=')))
    return {
      board: path.join(ROUTE_FIXTURES, prep.some((a) => a.startsWith('sedpcb=')) ? 'base-tune-skw.kicad_pcb' : 'base-tune.kicad_pcb'),
      project: path.join(ROUTE_FIXTURES, prep.some((a) => a.startsWith('sedpro=')) ? 'rules-tune-gap.kicad_pro' : 'rules-tune.kicad_pro'),
    };
  const zone = prep.includes('zone') ? '-zone' : '';
  const board = kind === 'quad' && prep.includes('six') ? 'six' : `${kind}${zone}`;
  return {
    board: path.join(ROUTE_FIXTURES, kind ? `base-${board}.kicad_pcb` : 'base.kicad_pcb'),
    project: prep.includes('rules') ? path.join(ROUTE_FIXTURES, kind ? `rules-${kind}.kicad_pro` : prep.includes('sizes') ? 'rules-sizes.kicad_pro' : 'rules.kicad_pro') : null,
  };
}

/** 錄製腳本的螢幕換算（pcbdraw-lib.sh 的 at()）與 KiCad 的 0.5 mm 格點吸附。 */
export const screenPx = (x: number, y: number): [number, number] => [Math.trunc(660 + (x - 100) * 28.3 + 0.5), Math.trunc(312 + (y - 95) * 28.3 + 0.5)];
export function cursorAt(x: number, y: number, grid = 0.5): Vec2 {
  const [sx, sy] = screenPx(x, y);
  const g = (v: number): number => Math.round(v / grid) * grid;
  return { x: g(100 + (sx - 660) / 28.3), y: g(95 + (sy - 312) / 28.3) };
}

/**
 * 游標的原始位置（不吸附格點；調長的起點、終點是它投影到走線上的點，16-K）：KiCad 實際的換算是 28.343313 px/mm、
 * 螢幕 x 731 是板座標 102.5（rec-pcb74：x 95、100、110 的游標落在 95.020281、99.994999、109.979718）；y 照同樣的比例、
 * 482 是 101（推定：y 94 落在線下 0.014、103 落在線上 0.024，t30／trev、tside、tcorner 的起始側合得上）。
 */
export function rawCursorAt(x: number, y: number): Vec2 {
  const [sx, sy] = screenPx(x, y);
  return { x: 102.5 + (sx - 731) / 28.343313, y: 101 + (sy - 482) / 28.343313 };
}

interface ProjectSizes {
  board?: { design_settings?: { track_widths?: number[]; via_dimensions?: { diameter: number; drill: number }[] } };
}

/** 照錄製的步驟操作 RouteTool。 */
export class RouteReplay {
  readonly doc: BoardDoc;
  readonly editor: EdaEditor;
  readonly tool: RouteTool;
  active = 'F.Cu';
  /** select＝沒有工具、track＝Route Single Track、via＝Place Vias。 */
  mode: 'select' | 'track' | 'diff' | 'via' | 'tune' = 'select';
  at: Vec2 = { x: 100, y: 100 };
  /** 游標換成 KiCad 錄製時的像素並吸附 0.5 mm 格點；false＝照給的座標（調校工具的游標也是；16-N 在真實板子上照原本的轉角點）。 */
  snap = true;
  /** 姿態判斷的半徑（mm）：50 px ÷ 縮放；預設是 KiCad 錄製時的 28.3 px/mm（瀏覽器在別的縮放下佈時照它的縮放設）。 */
  postureRadius = 50 / 28.3;
  /** 游標的原始位置（調長用）。 */
  raw: Vec2 = { x: 100, y: 100 };
  /** 調長工具（16-K 單線、16-L 差分對與偏移）與各模式的設定（Ctrl+L、1～4 改）。 */
  readonly tune: TuneTool;
  tuneMode: TuneMode = 'single';
  private readonly tuneAll: Partial<Record<TuneMode, TuneSettings>> = {};
  get tuneSettings(): TuneSettings {
    return (this.tuneAll[this.tuneMode] ??= tuneDefaults(this.project, this.tuneMode));
  }
  set tuneSettings(st: TuneSettings) {
    this.tuneAll[this.tuneMode] = st;
  }
  /** 開著的 Tuning Pattern Properties：Target Length 的文字（是否全選）、Corner style、Single-sided；edit＝E 改既有的圖樣。 */
  /** field：打字進哪一欄（target、Maximum amplitude，rec-pcb78 ska2 點了 (877,159)）。 */
  private tuneDlg: { target: string; maxAmp: string; field: 'target' | 'maxAmp'; all: boolean; rounded: boolean; single: boolean; combo: boolean; edit: SList | null } | null = null;
  trackIdx = 0;
  viaIdx = 0;
  /** Q 設的自訂尺寸（16-D，rec-pcb62 qset）：useCustom 時線寬與過孔都用它。 */
  custom: CustomTrackVia = { track: 0.2, viaDiameter: 0.5, viaDrill: 0.3 };
  useCustom = false;
  /** 工具列的 Automatically select track width（rec-pcb62 wnoauto 點 (226,100) 關掉）。 */
  autoWidth = true;
  private screen: [number, number] | null = null;
  /** 佈線中第一下 W／Shift+W 不換（rec-pcb62 wr3）：記住已經吃掉第一下的那次佈線。 */
  private sizeKeySession = -1;
  /** 開著的 Track and Via Dimensions 對話框：三個欄位的文字、焦點、是否全選。 */
  private dlg: { f: string[]; i: number; all: boolean } | null = null;
  /** Differential Pair Dimensions 對話框（16-J，rec-pcb72 dcust）與設好的自訂差分對尺寸。 */
  private dpDlg: { f: string[] } | null = null;
  dpCustom: DiffPairSize | null = null;
  /** 層對與預設（16-E，rec-pcb63）：null＝還沒設過（最上、最下層）。 */
  pair: LayerPair | null = null;
  presets: LayerPairPreset[] = [];
  /**
   * 開著的 Select Layer（列出的層、要放的過孔、框的上緣在螢幕上的 y）或 Select Copper Layer Pair（兩欄勾的層、預設、選到的
   * 列、Label 欄正在輸入的文字）。座標照 KiCad 的版面（dlgclick 是相對於框的左上角）。
   */
  private sel: { layers: string[]; type: ViaType; top: number } | null = null;
  private pairDlg: { top: string; bottom: string; presets: LayerPairPreset[]; row: number; typing: string | null } | null = null;
  /** Select Layer 在這次開啟中的位置（KiCad 記得對話框的位置：rec-pcb63 selpos）。 */
  private selTop: number | null = null;
  /** 開著的 Cleanup Tracks and Vias（16-G）：按過 Build Changes 沒有；勾選框的狀態（KiCad 會記住，下次開還是一樣）。 */
  private cleanDlg: { built: boolean } | null = null;
  private cleanOpts: CleanupOptions = { ...DEFAULT_CLEANUP };
  /** 右鍵選單打開的位置（Break Track 用）。 */
  private ctxAt: Vec2 | null = null;
  /** 拖曳中（16-H：D、G、選取工具按住走線拖）。 */
  private drag: DragSession | null = null;
  /** 選取工具點選的物件（16-F：焊盤或封裝，給 Shift+X／Shift+E／Shift+F 用）。 */
  selection: { node: SList; kind: string }[] = [];
  /** Route Selected 等還沒佈的焊盤（main.ts 的 routeQueue）。 */
  private queue: { pads: Vec2[]; fromEnd: boolean; auto: boolean } | null = null;
  private queueBusy = false;
  private board;
  private world: { board: BoardShape; w: RouteWorld } | null = null;
  /** Interactive Router Settings（錄製的 `mode` 步驟會改）。 */
  readonly settings: RouterSettings;
  private readonly trackSizes: number[];
  private readonly viaSizes: { diameter: number; drill: number }[];

  constructor(
    boardText: string,
    readonly project: unknown = {},
    settings: RouterSettings = DEFAULT_ROUTER_SETTINGS,
  ) {
    this.settings = { ...settings };
    this.doc = BoardDoc.parse(boardText);
    this.editor = new EdaEditor(this.doc);
    this.board = this.doc.shape();
    const sizes = (project ?? {}) as ProjectSizes;
    this.trackSizes = sizes.board?.design_settings?.track_widths ?? [0];
    this.viaSizes = sizes.board?.design_settings?.via_dimensions ?? [{ diameter: 0, drill: 0 }];
    this.tool = new RouteTool({
      board: () => this.board,
      project: () => this.project,
      activeLayer: () => this.active,
      showLayer: (l) => {
        this.active = l;
      },
      settings: () => this.settings,
      trackWidth: () => (this.useCustom ? this.custom.track : this.trackIdx > 0 ? this.trackSizes[this.trackIdx] ?? null : null),
      viaSize: () => this.viaOverride(),
      diffPairSize: () => this.dpCustom,
      autoTrackWidth: () => this.autoWidth,
      layerPair: () => this.currentPair(),
      commit: (label, fn) => {
        this.editor.history.transaction(label, () => fn(routeOps(this.editor, this.doc.root, label, this.board.copperLayers)));
        this.board = this.doc.shape();
      },
      undo: () => {
        this.editor.undo();
        this.board = this.doc.shape();
      },
      postureRadius: () => this.postureRadius,
      world: () => {
        if (this.world?.board !== this.board) this.world = { board: this.board, w: new RouteWorld(this.board, this.project) };
        return this.world.w;
      },
      changed: () => undefined,
      warp: (p) => {
        this.at = { ...p };
      },
      finished: () => this.queueNext(),
    });
    this.tune = new TuneTool({
      board: () => this.board,
      world: () => this.routeWorld(),
      timing: () => this.timing(),
      mode: () => this.tuneMode,
      settings: () => this.tuneSettings,
      layer: () => this.active,
      members: () => new Set(patternIndex(this.doc.root).keys()),
      pickTol: () => 0,
      commit: (label, edit) => this.applyTune(label, edit),
      changed: () => undefined,
    });
  }

  /** 調長工具裡的鍵（Esc、1～4、Ctrl+L）；不是這些回傳 false。 */
  private tuneKey(k: string): boolean {
    const step = { '1': ['spacing', 1], '2': ['spacing', -1], '3': ['amp', 1], '4': ['amp', -1] } as const;
    if (k in step) {
      const [what, dir] = step[k as keyof typeof step];
      this.tuneSettings = stepTune(this.tuneSettings, what, dir);
      this.tune.refresh();
      return true;
    }
    if (k === 'Escape') {
      if (!this.tune.cancel()) {
        this.tune.stop();
        this.mode = 'select';
      }
      return true;
    }
    if (k === 'ctrl+l') {
      const st = this.tuneSettings;
      this.tuneDlg = { target: st.target === null ? '' : String(st.target), maxAmp: '', field: 'target', all: true, rounded: st.rounded, single: st.singleSided, combo: false, edit: null };
      return true;
    }
    return false;
  }

  /** Tuning Pattern Properties 開著時的鍵：Ctrl+A 全選、下拉開著時 Up／Down 換、Enter 收下拉或按 OK、Esc 取消。 */
  private tuneDialogKey(k: string): void {
    const d = this.tuneDlg!;
    if (d.combo) {
      if (k === 'Up') d.rounded = false;
      else if (k === 'Down') d.rounded = true;
      else if (k === 'Return' || k === 'Escape') d.combo = false;
      else throw new Error(`重播：下拉選單裡不支援的鍵 ${k}`);
      return;
    }
    if (k === 'ctrl+a') {
      d.all = true;
      return;
    }
    if (k === 'Escape') {
      this.tuneDlg = null;
      return;
    }
    if (k !== 'Return') throw new Error(`重播：Tuning Pattern Properties 裡不支援的鍵 ${k}`);
    this.tuneDlg = null;
    const v = d.target.trim() === '' ? null : Number(d.target);
    const skew = (d.edit ? readPattern(d.edit).mode : this.tuneMode) === 'diff_pair_skew';
    // 偏移：0 或負的目標存成 0、範圍 0～2147.483647（rec-pcb77 sktn、rec-pcb78 ska2）
    const range: [number, number] | undefined = skew && v !== null && v <= 0 ? [0, SKEW_UNSET_MAX] : undefined;
    const target = skew ? Math.max(0, v ?? 0) : v !== null && Number.isFinite(v) && v > 0 ? v : null;
    const maxAmp = d.maxAmp.trim() === '' ? undefined : Number(d.maxAmp);
    if (d.edit) {
      const info = readPattern(d.edit);
      const t = target ?? info.settings.target ?? 0;
      info.settings = { ...info.settings, target: t, rounded: d.rounded, singleSided: d.single, ...(maxAmp !== undefined ? { maxAmp } : {}) };
      [info.targetMin, info.targetMax] = range ?? [t - TUNE_TOLERANCE, t + TUNE_TOLERANCE];
      this.applyTune('Edit Tuning Pattern', regenerateEdit(this.board, d.edit, info, this.routeWorld(), this.timing()));
      return;
    }
    const { range: _old, ...rest } = this.tuneSettings;
    this.tuneSettings = { ...rest, target, rounded: d.rounded, singleSided: d.single, ...(maxAmp !== undefined ? { maxAmp } : {}), ...(range ? { range } : {}) };
    this.tune.refresh();
  }

  /** Edit › Update All Tuning Patterns（rec-pcb75 upd）。 */
  private updateAllTuning(): void {
    const label = 'Update All Tuning Patterns';
    const pats = this.doc.root.lists().filter(isTuningPattern);
    if (!pats.length) return;
    this.editor.history.transaction(label, () => {
      for (const g of pats) {
        const b = this.doc.shape();
        applyTuneEdit(this.editor, this.doc.root, label, regenerateEdit(b, g, undefined, new RouteWorld(b, this.project), boardTiming(this.doc.root, this.project, b)), false);
      }
    });
    this.board = this.doc.shape();
    this.selection = [];
  }

  private timingCache: { board: BoardShape; t: NetTiming } | null = null;
  /** 現在這塊板的網路延遲（時域調校，16-M）。 */
  private timing(): NetTiming {
    if (this.timingCache?.board !== this.board) this.timingCache = { board: this.board, t: boardTiming(this.doc.root, this.project, this.board) };
    return this.timingCache.t;
  }

  /** 現在這塊板的障礙物（調長的振幅限制）。 */
  private routeWorld(): RouteWorld {
    if (this.world?.board !== this.board) this.world = { board: this.board, w: new RouteWorld(this.board, this.project) };
    return this.world.w;
  }

  /** 調長的修改寫回板上（一步復原）。 */
  applyTune(label: string, edit: TuneEdit): void {
    applyTuneEdit(this.editor, this.doc.root, label, edit);
    this.board = this.doc.shape();
    this.selection = [];
  }

  /** 開著的 Select Layer 列出的層（測試用）。 */
  get selectList(): string[] | null {
    return this.sel ? [...this.sel.layers] : null;
  }

  currentPair(): LayerPair {
    const cu = this.board.copperLayers;
    return this.pair ?? [cu[0]!, cu[cu.length - 1]!];
  }

  /** Via 下拉選的預定義尺寸（0＝網路類別）。 */
  private viaOverride(): { diameter: number; drill: number } | null {
    if (this.useCustom) return { diameter: this.custom.viaDiameter, drill: this.custom.viaDrill };
    return this.viaIdx > 0 ? this.viaSizes[this.viaIdx] ?? null : null;
  }

  /** 由錄製的實驗建立（起點板與專案檔照 routedemo 的參數）。 */
  static forRun(run: RecordedRun, settings?: RouterSettings): RouteReplay {
    const f = baseFiles(run.prep);
    const project = f.project ? (JSON.parse(fs.readFileSync(f.project, 'utf8')) as unknown) : {};
    return new RouteReplay(fs.readFileSync(f.board, 'utf8'), project, settings);
  }

  get root(): SList {
    return this.doc.root;
  }

  run(steps: readonly string[]): this {
    for (const s of steps) this.step(s);
    return this;
  }

  step(s: string): void {
    const [cmd, ...args] = s.trim().split(/\s+/);
    const n = args.map(Number);
    switch (cmd) {
      case 'start':
        this.moveTo(n[0]!, n[1]!);
        this.key('x');
        return;
      // 差分對（16-J，rec-pcb71）：游標移到 (x,y) 按 6
      case 'dp':
        this.moveTo(n[0]!, n[1]!);
        this.key('6');
        return;
      case 'move':
        this.moveTo(n[0]!, n[1]!);
        return;
      // 調長（16-K，rec-pcb74）：tc＝先移到上方 0.5 再移過去點（KiCad 要游標動過才會點到走線）；tl＝Ctrl+L 打目標長度按 Enter
      case 'tc':
        this.moveTo(n[0]!, n[1]! - 0.5);
        this.moveTo(n[0]!, n[1]!);
        this.click();
        return;
      // 時域（16-M，rec-pcb80）：td <延遲> <欄位 x>＝Ctrl+L、點 Target Delay 的 radio 與它的欄位、打延遲、Enter
      case 'td': {
        this.key('ctrl+l');
        const { range: _old, ...rest } = this.tuneSettings;
        this.tuneDlg = null;
        this.tuneSettings = { ...rest, target: Number(args[0]), delay: true };
        this.tune.refresh();
        return;
      }
      case 'tl':
      case 'tla':
        this.key('ctrl+l');
        if (cmd === 'tla') this.key('ctrl+a');
        this.step(`typ ${args[0]}`);
        this.key('Return');
        return;
      // 對話框裡按名稱點勾選框（rec-pcb74 tsingle：press "$T" Single-sided）
      case 'press': {
        const name = s.trim().split(/\s+/).slice(2).join(' ');
        if (this.tuneDlg && name === 'Single-sided') this.tuneDlg.single = !this.tuneDlg.single;
        else throw new Error(`重播不支援的步驟：${s}`);
        return;
      }
      case 'glide':
        for (let i = 1; i <= 8; i++) this.moveTo(n[0]! + ((n[2]! - n[0]!) * i) / 8, n[1]! + ((n[3]! - n[1]!) * i) / 8);
        return;
      // 選取工具按住走線拖到 (x1,y1) 放開（rec-pcb67 mdrag；Preferences 的預設 Drag (45 degree mode)）
      case 'mdrag':
        this.moveTo(n[0]!, n[1]!);
        this.startDrag('45');
        for (let i = 1; i <= 8; i++) this.moveTo(n[0]! + ((n[2]! - n[0]!) * i) / 8, n[1]! + ((n[3]! - n[1]!) * i) / 8);
        this.endDrag(true);
        return;
      case 'click':
        this.moveTo(n[0]!, n[1]!);
        this.click();
        return;
      case 'dclick':
        this.moveTo(n[0]!, n[1]!);
        this.click();
        this.click();
        if (this.tool.routing) this.tool.finish();
        return;
      case 'key':
        for (const k of args) this.key(k);
        return;
      case 'mode':
        // 名稱可以加引號或不加（rec-pcb69：mode Shove 'Shove vias'）
        this.setMode([...s.trim().slice(4).matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? ''));
        return;
      case 'frame':
      case 'shot':
      case 'dlg':
      case 'sleep':
      // mpos：只是記下游標位置（rec-pcb64）
      case 'mpos':
        return;
      // 選單列：只認得 Route › Set Layer Pair…（rec-pcb63）
      case 'menu': {
        const m = quoted(s)[0];
        if (m === 'Edit/Update All Tuning Patterns') return this.updateAllTuning();
        if (m === 'Tools/Cleanup Tracks & Vias...') {
          this.cleanDlg = { built: false };
          return;
        }
        if (m !== 'Route/Set Layer Pair...') throw new Error(`重播不支援的步驟：${s}`);
        const [top, bottom] = this.currentPair();
        this.pairDlg = { top, bottom, presets: this.presets.map((p) => ({ ...p })), row: -1, typing: null };
        return;
      }
      case 'dlgclick':
        // Tuning Pattern Properties 的 Corner style 下拉（rec-pcb74 tchamf：(534,247)）
        if (this.tuneDlg) {
          // 偏移模式的 Maximum amplitude 欄（rec-pcb78 ska2：(877,159)，欄位在 (814,142) 126×34）
          if (n[0]! >= 814 && n[0]! < 940 && n[1]! >= 142 && n[1]! < 176) {
            this.tuneDlg.field = 'maxAmp';
            this.tuneDlg.all = false;
            return;
          }
          if (!(n[0]! >= 457 && n[0]! < 614 && n[1]! >= 240 && n[1]! < 285)) throw new Error(`重播：Tuning Pattern Properties 不認得的位置 (${n[0]},${n[1]})`);
          this.tuneDlg.combo = true;
          return;
        }
        this.dialogClick(n[0]!, n[1]!);
        return;
      // Cleanup Tracks and Vias 的九個勾選框（rec-pcb65 的 opts）
      case 'opts':
        if (!this.cleanDlg) throw new Error('重播：opts 時沒有 Cleanup 對話框');
        this.cleanOpts = cleanupOptionsFrom(n);
        return;
      // 右側工具列：只認得 Route Single Track（y 245，rec-pcb62 ctxi、qidle）
      case 'tb':
        if (n[0] !== 245) throw new Error(`重播不支援的步驟：${s}`);
        if (this.tool.routing) this.tool.stop();
        this.mode = 'track';
        return;
      // 右鍵選單（16-D，rec-pcb62）：ctx 只是讀出選單；ctxdo 執行其中一項（只認得 Select Track/Via Width 子選單）
      case 'ctx':
        return;
      case 'ctxdo': {
        // ctxdo <名稱> <路徑> [x y]：給了位置時先移過去按右鍵（選取工具：游標下沒有選取中的物件時改選它）
        const xy = s.slice(s.lastIndexOf("'") + 1).trim().split(/\s+/).filter(Boolean).map(Number);
        if (xy.length === 2) {
          this.at = cursorAt(xy[0]!, xy[1]!);
          if (this.mode === 'select') this.select(true);
        }
        this.ctxAt = { ...this.at };
        // 路徑用 / 分隔；KiCad 的標籤本身有 / 時（Select Track/Via Width）錄製腳本改用「 > 」分隔
        this.menuItem((quoted(s)[0] ?? '').split(' > ').join('/'));
        return;
      }
      // 直接用 xdotool 點螢幕：只認得工具列的 Automatically select track width (226,100)（rec-pcb62 wnoauto）
      case 'xdotool':
        if (args[0] === 'mousemove') this.screen = [n[1]!, n[2]!];
        else if (args[0] === 'click' && this.screen?.[0] === 226 && this.screen[1] === 100) this.autoWidth = !this.autoWidth;
        else throw new Error(`重播不支援的步驟：${s}`);
        return;
      // 對話框裡打字（rec-pcb62 qset）：全選時取代，否則接在後面；層對預設的 Label 欄（rec-pcb63 presetlbl）
      case 'typ': {
        if (this.pairDlg?.typing !== null && this.pairDlg?.typing !== undefined) {
          this.pairDlg.typing += s.trim().slice(3).trim();
          return;
        }
        if (this.tuneDlg) {
          const text = s.trim().slice(3).trim();
          const d = this.tuneDlg;
          if (d.field === 'maxAmp') d.maxAmp = d.all ? text : d.maxAmp + text;
          else d.target = d.all ? text : d.target + text;
          d.all = false;
          return;
        }
        const d = this.dlg;
        if (!d) throw new Error('重播：typ 時沒有對話框');
        const text = s.trim().slice(3).trim();
        d.f[d.i] = d.all ? text : d.f[d.i] + text;
        d.all = false;
        return;
      }
      default:
        throw new Error(`重播不支援的步驟：${s}`);
    }
  }

  /**
   * `mode '單選鈕' '勾選框'…`（rec-pcb56）：在 Interactive Router Settings 依序按下。單選鈕換模式；勾選框切換
   * （錄製時每次都從預設開始，所以等於勾上）。
   */
  private setMode(names: string[]): void {
    const radio: Record<string, RouterMode> = { 'Highlight collisions': 'highlight', Shove: 'shove', 'Walk around': 'walkaround' };
    const box: Record<string, keyof RouterSettings> = {
      'Free angle mode': 'freeAngle',
      'Allow DRC violations': 'allowViolations',
      'Shove vias': 'shoveVias',
      'Jump over obstacles': 'jumpOver',
      'Remove redundant tracks': 'removeRedundant',
      'Optimize pad connections': 'optimizePads',
      'Smooth dragged segments': 'smoothDragged',
      'Optimize entire track being dragged': 'optimizeEntire',
      'Use mouse path to set track posture': 'mousePosture',
      'Fix all segments on click': 'fixAllOnClick',
    };
    const st = this.settings as unknown as Record<string, unknown>;
    for (const n of names) {
      if (radio[n]) this.settings.mode = radio[n];
      else if (box[n]) st[box[n]] = !st[box[n]];
      else throw new Error(`重播不認得的設定：${n}`);
    }
  }

  /**
   * 對話框裡點一下（座標相對於 KiCad 的框，rec-pcb63）。Select Layer：第一列的中心在 y 47、列高 25。Select Copper Layer
   * Pair：上層欄的勾選框 x 26、下層欄 x 148，列的中心 y 64+25i；箭頭 (297,92) 加入預設；OK (569,187)；預設表格第一列
   * 的中心 y 87、列高 29，Ena 欄 x 341，Label 欄 x 597（點了之後打字是 Label）。
   */
  private dialogClick(x: number, y: number): void {
    if (this.sel) return this.pickRow(Math.floor((y - 35) / 25));
    if (this.cleanDlg) {
      // Build Changes (577,512 127×34)；Build 之後同一個位置是 Update PCB
      if (!(x >= 577 && x < 704 && y >= 512 && y < 546)) throw new Error(`重播：Cleanup 對話框不認得的位置 (${x},${y})`);
      if (!this.cleanDlg.built) this.cleanDlg.built = true;
      else {
        this.cleanDlg = null;
        this.applyCleanup();
      }
      return;
    }
    const d = this.pairDlg;
    if (!d) throw new Error('重播：dlgclick 時沒有對話框');
    this.commitLabel();
    const cu = this.board.copperLayers;
    const row = Math.floor((y - 52) / 25);
    if (Math.abs(x - 26) < 10 && cu[row]) d.top = cu[row]!;
    else if (Math.abs(x - 148) < 10 && cu[row]) d.bottom = cu[row]!;
    else if (Math.abs(x - 297) < 18 && Math.abs(y - 92) < 17) d.presets.push({ top: d.top, bottom: d.bottom, enabled: true, label: '' });
    else if (Math.abs(x - 569) < 43 && Math.abs(y - 187) < 17) {
      this.pair = [d.top, d.bottom];
      this.presets = d.presets;
      this.pairDlg = null;
    } else if (x >= 331 && x < 608 && y >= 73) {
      const r = Math.floor((y - 73) / 29);
      if (!d.presets[r]) return;
      d.row = r;
      // KiCad 編輯 Label 之後表格往右捲，Ena 欄捲出去了（presetlbl-1：之後點 Ena 的位置沒有改到勾選）
      if (x >= 560) d.typing = '';
    } else throw new Error(`重播：Select Copper Layer Pair 不認得的位置 (${x},${y})`);
  }

  /** Label 欄打完字（Enter 或點別的地方）。 */
  private commitLabel(): void {
    const d = this.pairDlg;
    if (!d || d.typing === null) return;
    if (d.typing && d.presets[d.row]) d.presets[d.row]!.label = d.typing;
    d.typing = null;
  }

  /** Select Layer 選了第 i 列：線頭帶著那種過孔到那一層。 */
  private pickRow(i: number): void {
    const d = this.sel!;
    const layer = d.layers[i];
    if (!layer) return;
    this.sel = null;
    this.tool.placeViaTo(layer, d.type);
  }

  /** 開 Select Layer：通孔列出全部銅層，盲埋孔與微孔不列目前這一層；第一次開在游標正中（框高 58+25n）。 */
  private openSelect(type: ViaType): void {
    const cur = this.tool.layer;
    if (!cur) return;
    const cu = this.board.copperLayers;
    const layers = type === 'through' ? [...cu] : cu.filter((l) => l !== cur);
    const h = 58 + 25 * layers.length;
    this.selTop ??= Math.round(screenPx(this.at.x, this.at.y)[1] + 1 - h / 2);
    this.sel = { layers, type, top: this.selTop };
  }

  private moveTo(x: number, y: number): void {
    this.at = this.snap ? cursorAt(x, y) : { x, y };
    this.raw = this.snap ? rawCursorAt(x, y) : { x, y };
    if (this.mode === 'tune' && !this.tuneDlg) return this.tune.move(this.raw);
    if (this.drag) this.drag.update(this.at);
    else if ((this.mode === 'track' || this.mode === 'diff') && this.tool.routing) this.tool.move(this.at);
  }

  /** 在游標處開始拖曳（同 main.ts 的 startTrackDrag）。 */
  private startDrag(mode: DragMode): void {
    const st = dragStart(this.board, this.at, mode, this.active);
    if (!st) return;
    const walk = this.settings.mode === 'walkaround';
    const shove = this.settings.mode === 'shove' && mode === '45' && st.kind !== 'via';
    if ((walk || shove) && this.world?.board !== this.board) this.world = { board: this.board, w: new RouteWorld(this.board, this.project) };
    const engine = shove ? new ShoveEngine({ board: this.board, world: this.world!.w, layer: st.line.layer, shoveVias: this.settings.shoveVias }) : null;
    this.drag = new DragSession(st, { mode, world: walk ? this.world!.w : null, optimizeEntire: this.settings.optimizeEntire, shove: engine ? { engine, stack: new ShoveStack(engine) } : null });
  }

  /** 結束拖曳：commit＝點擊固定（有改到才寫回），否則取消。 */
  private endDrag(commit: boolean): void {
    const d = this.drag;
    this.drag = null;
    if (!d || !commit || !d.changed) return;
    const label = 'Drag';
    this.editor.history.transaction(label, () => {
      const ops = routeOps(this.editor, this.doc.root, label, this.board.copperLayers);
      applyDrag({ segment: ops.segment, remove: ops.remove, moveVia: (node, at) => this.editor.edit(label, node, () => void node.child('at')?.items.splice(1, 2, at.x, at.y)) }, d.result);
    });
    this.board = this.doc.shape();
    this.selection = [];
  }

  private click(): void {
    if (this.drag) return this.endDrag(true);
    // Select Layer 開著時點的是游標下的那一列（rec-pcb63 selret：Enter 沒有關掉對話框，接著的點擊選了 In1.Cu）
    if (this.sel) {
      const y = screenPx(this.at.x, this.at.y)[1];
      return this.pickRow(Math.floor((y - this.sel.top - 35) / 25));
    }
    if (this.mode === 'tune') return this.tune.click(this.raw);
    if (this.mode === 'track') {
      if (this.tool.routing) this.tool.click(this.at);
      else this.tool.begin(this.at);
    } else if (this.mode === 'diff') {
      if (this.tool.routing) this.tool.click(this.at);
      else this.tool.beginDiffPair(this.at);
    } else if (this.mode === 'via') {
      const v = viaPlacement(this.board, this.project, this.at, this.viaOverride());
      this.editor.history.transaction('Place Via', () => placeViaOps(routeOps(this.editor, this.doc.root, 'Place Via', this.board.copperLayers), this.board, v));
      this.board = this.doc.shape();
    } else this.select();
  }

  /**
   * 選取工具的點選（16-F）：游標下的焊盤，否則封裝（焊盤外框加 1 mm 的範圍，routedemo 的 courtyard），否則什麼都沒選
   * （rec-pcb64 rsrat：飛線點不到）。
   */
  private select(keep = false): void {
    // 右鍵（ctxdo）：游標下有選取中的物件時保留選取
    const items = routeItemsAt(this.board, this.at);
    const sel = new Set(this.selection.map((x) => x.node));
    if (keep && items.some((it) => sel.has(it.kind === 'pad' ? it.pad.pad.node : it.kind === 'via' ? it.via.node : it.track.node))) return;
    // 過孔、走線、焊盤（走線蓋在焊盤上時選走線，rec-pcb65 upad-sel；pickAt 的順序）
    const it = items.find((x) => x.kind === 'via') ?? items.find((x) => x.kind === 'track') ?? items.find((x) => x.kind === 'pad');
    // 點到 tuning pattern 的成員是選到整個圖樣（rec-pcb75 sel、selstr：蛇形後面剩下的直線也是成員）
    const pat = it?.kind === 'track' ? patternIndex(this.doc.root).get(it.track.node.text('uuid') ?? '') : undefined;
    if (pat) {
      this.selection = [{ node: pat, kind: 'tuning' }];
      return;
    }
    if (it) {
      this.selection = [it.kind === 'pad' ? { node: it.pad.pad.node, kind: 'pad' } : it.kind === 'via' ? { node: it.via.node, kind: 'via' } : { node: it.track.node, kind: 'track' }];
      return;
    }
    // 沒點到東西但在 tuning pattern 的範圍裡（rec-pcb77 dpdel、dpedit）
    const area = this.doc.root.lists().find((n) => isTuningPattern(n) && patternHit(readPattern(n), this.at));
    if (area) {
      this.selection = [{ node: area, kind: 'tuning' }];
      return;
    }
    const f = this.board.footprints.find((fp) => {
      const xs = fp.pads.map((pp) => pp.geometry.at.x);
      const ys = fp.pads.map((pp) => pp.geometry.at.y);
      return xs.length > 0 && this.at.x >= Math.min(...xs) - 1 && this.at.x <= Math.max(...xs) + 1 && this.at.y >= Math.min(...ys) - 1 && this.at.y <= Math.max(...ys) + 1;
    });
    this.selection = f ? [{ node: f.shape.node, kind: 'footprint' }] : [];
  }

  /** 佇列的下一個焊盤（同 main.ts 的 routeQueueNext）；都佈完回到選取工具。 */
  private queueNext(): void {
    const q = this.queue;
    if (!q || this.queueBusy || this.tool.routing) return;
    this.queueBusy = true;
    try {
      while (q.pads.length) {
        const p = q.pads.shift()!;
        if (!this.tool.beginSelected(p, q.fromEnd)) continue;
        if (!q.auto || !this.tool.attemptFinish()) {
          if (this.tool.routing) return;
        }
      }
      this.queue = null;
      this.mode = 'select';
    } finally {
      this.queueBusy = false;
    }
  }

  /** 刪掉一組走線與過孔（Delete、Back、Unroute Selected、Shift+Del）。 */
  private removeCopper(label: string, nodes: SList[]): void {
    if (nodes.length) {
      this.editor.history.transaction(label, () => this.editor.remove(nodes, this.doc.root, label));
      this.board = this.doc.shape();
    }
    this.selection = [];
  }

  /** Cleanup Tracks and Vias 的 Update PCB。 */
  private applyCleanup(): void {
    // Update PCB 時 KiCad 的選取已經清掉了：勾著 Selected items only 時清單有列出、但實際什麼都沒刪（rec-pcb65 clsel）
    const plan = cleanupPlan(this.board, this.cleanOpts, []);
    if (!plan.remove.length && !plan.edits.length) return;
    this.editor.history.transaction('Cleanup Tracks and Vias', () => applyCleanupPlan(routeOps(this.editor, this.doc.root, 'Cleanup Tracks and Vias', this.board.copperLayers), plan));
    this.board = this.doc.shape();
    this.selection = [];
  }

  /** 佈線工具右鍵選單 Select Track/Via Width 的一項（main.ts 的 openRouterMenu）。 */
  private menuItem(p: string): void {
    if (/^Select Layer and Place Micro Via(\.\.\.|…)?$/.test(p)) return this.openSelect('micro');
    if (p === 'Unroute Selected') return this.removeCopper(p, unrouteSelection(this.board, this.selection));
    if (p === 'Select Differential Pair Dimensions/Use Net Class Values') {
      this.dpCustom = null;
      return;
    }
    if (/^Select Differential Pair Dimensions\/Use Custom Values(\.\.\.|…)?$/.test(p)) {
      const r = netclassRules(this.project, this.tool.nets[0] ?? '');
      const c = this.dpCustom ?? { width: r.diffPairWidth, gap: r.diffPairGap, viaGap: r.diffPairViaGap };
      this.dpDlg = { f: [String(c.width), String(c.gap), String(c.viaGap)] };
      return;
    }
    if (p === 'Break Track') {
      if (this.mode === 'track' && this.tool.routing) return;
      const hit = breakPoint(this.board, this.ctxAt ?? this.at, this.active);
      if (!hit) return;
      this.editor.history.transaction(p, () => breakTrackOps(routeOps(this.editor, this.doc.root, p, this.board.copperLayers), hit));
      this.board = this.doc.shape();
      this.selection = [];
      return;
    }
    const m = /^Select Track\/Via Width\/(.*)$/.exec(p);
    if (!m) throw new Error(`重播不支援的選單項目：${p}`);
    const label = m[1]!.replace(/(\.\.\.|…)$/, '');
    const f4 = (v: number): string => v.toFixed(4);
    const ti = this.trackSizes.findIndex((w, i) => label === (i === 0 ? 'Track netclass width' : `Track ${f4(w)} mm`));
    const vi = this.viaSizes.findIndex((v, i) => label === (i === 0 ? 'Via netclass values' : `Via ${f4(v.diameter)} mm, hole ${f4(v.drill)} mm`));
    if (ti >= 0) {
      // 佈線中選線寬：之後的 W 不再吃掉第一下（ctxww）
      if (this.tool.routing) {
        this.tool.chooseWidth();
        this.sizeKeySession = this.tool.session;
      }
      this.trackIdx = ti;
      this.useCustom = false;
    } else if (vi >= 0) {
      this.viaIdx = vi;
      this.useCustom = false;
    } else if (label === 'Use Net Class Values') {
      this.trackIdx = this.viaIdx = 0;
      this.useCustom = false;
      this.autoWidth = false;
    } else if (label === 'Use Custom Values') this.key('q');
    else if (label === 'Use Starting Track Width') {
      this.autoWidth = true;
      this.useCustom = false;
    }
    else throw new Error(`重播不認得的選單項目：${p}`);
  }

  /** Track and Via Dimensions 對話框開著時的鍵：Ctrl+A 全選、Tab 下一欄、Enter 確定、Esc 取消。 */
  private dialogKey(k: string): void {
    const d = this.dlg!;
    switch (k) {
      case 'ctrl+a':
        d.all = true;
        return;
      case 'Tab':
        d.i = (d.i + 1) % d.f.length;
        d.all = true;
        return;
      case 'Return': {
        const v = d.f.map(Number);
        this.dlg = null;
        if (v.some((x) => !(x > 0))) return;
        this.custom = { track: v[0]!, viaDiameter: v[1]!, viaDrill: v[2]! };
        this.useCustom = true;
        return;
      }
      case 'Escape':
        this.dlg = null;
        return;
      default:
        throw new Error(`重播：對話框裡不支援的鍵 ${k}`);
    }
  }

  /** xdotool 的鍵名。 */
  key(k: string): void {
    if (this.dlg) return this.dialogKey(k);
    if (this.tuneDlg) return this.tuneDialogKey(k);
    if (this.mode === 'tune' && this.tuneKey(k)) return;
    if (this.dpDlg) {
      // Esc 取消；Enter 照欄位設好（欄位編輯還沒錄）
      if (k === 'Return') {
        const v = this.dpDlg.f.map(Number);
        if (v.every((x) => x > 0)) this.dpCustom = { width: v[0]!, gap: v[1]!, viaGap: v[2]! };
      } else if (k !== 'Escape') throw new Error(`重播：差分對尺寸對話框裡不支援的鍵 ${k}`);
      this.dpDlg = null;
      return;
    }
    if (this.cleanDlg) {
      // Enter 是 Build Changes（預設按鈕，clnok：對話框還開著）；Esc 取消
      if (k === 'Escape') this.cleanDlg = null;
      else if (k === 'Return') this.cleanDlg.built = true;
      else throw new Error(`重播：Cleanup 對話框裡不支援的鍵 ${k}`);
      return;
    }
    if (this.sel) {
      // Select Layer：Enter 沒有作用（selret），Esc 取消
      if (k === 'Escape') this.sel = null;
      else if (k !== 'Return') throw new Error(`重播：Select Layer 裡不支援的鍵 ${k}`);
      return;
    }
    if (this.pairDlg) {
      if (k === 'Return') this.commitLabel();
      else if (k === 'Escape') this.pairDlg = null;
      else throw new Error(`重播：Select Copper Layer Pair 裡不支援的鍵 ${k}`);
      return;
    }
    const routing = (this.mode === 'track' || this.mode === 'diff') && this.tool.routing;
    if (this.drag) {
      if (k === 'Escape') return this.endDrag(false);
      throw new Error(`重播：拖曳中不支援的鍵 ${k}`);
    }
    switch (k) {
      // D／G（16-H）：選取工具待命時從游標下的走線或過孔開始拖
      case 'd':
      case 'g':
        if (this.mode === 'select') this.startDrag(k === 'd' ? '45' : 'free');
        return;
      case 'x':
        this.mode = 'track';
        if (!this.tool.routing) this.tool.begin(this.at);
        return;
      case '6':
        this.mode = 'diff';
        if (!this.tool.routing) this.tool.beginDiffPair(this.at);
        return;
      case 'ctrl+shift+x':
        if (this.tool.routing) this.tool.stop();
        this.mode = 'via';
        return;
      case 'Escape':
        if (this.mode === 'via') this.mode = 'select';
        else if (this.mode === 'track' && this.queue) {
          // Route Selected 等：Esc 一次就回到選取工具（rec-pcb64 rsfp）
          this.queue = null;
          this.tool.stop();
          this.mode = 'select';
        } else if ((this.mode === 'track' || this.mode === 'diff') && !this.tool.cancel()) this.mode = 'select';
        else if (this.mode === 'select') this.selection = [];
        return;
      // 從選取開始佈線（16-F，rec-pcb64）：Shift+X、Shift+E、Shift+F；沒有選焊盤或封裝時沒有作用（rsnone、rsrat）
      case 'shift+x':
      case 'shift+e':
      case 'shift+f': {
        if (routing) return;
        const pads = selectedRoutePads(this.board, this.selection);
        if (!pads.length) return;
        this.selection = [];
        this.mode = 'track';
        this.queue = { pads, fromEnd: k === 'shift+e', auto: k === 'shift+f' };
        this.queueNext();
        return;
      }
      // 全選（rec-pcb64 sfall）：只記封裝（Shift+F 用得到的）
      case 'ctrl+a':
        if (this.mode === 'select') this.selection = this.board.footprints.map((f) => ({ node: f.shape.node, kind: 'footprint' }));
        return;
      case 'ctrl+e':
        if (routing) {
          this.tool.continueFromEnd();
          this.queue ??= { pads: [], fromEnd: false, auto: false };
        }
        return;
      case 'f':
        if (!routing) throw new Error('重播不支援沒有在佈線時的 F（Change Side / Flip）');
        this.tool.attemptFinish();
        return;
      // 待命時 V（Toggle Layer）在層對的兩層之間切換（推定：沒有錄到設了層對之後的 V）
      case 'v': {
        const [top, bottom] = this.currentPair();
        if (routing) this.tool.toggleVia();
        else this.active = this.active === top ? bottom : top;
        return;
      }
      case 'slash':
        if (routing) this.tool.togglePosture();
        return;
      // Finish（16-J，rec-pcb71 dend）
      case 'End':
        if (routing) this.tool.finishHere();
        return;
      // 選取工具：Back 是 Unroute Segment（16-G，rec-pcb65 back）
      case 'BackSpace':
        if (routing) this.tool.undoLast();
        else if (this.mode === 'select') this.removeCopper('Unroute Segment', selectedCopper(this.board, this.selection));
        return;
      // U（Select/Expand Connection）、Delete、Shift+Del（Delete Full Track）（16-G，rec-pcb65）
      case 'u':
        if (this.mode === 'select')
          this.selection = expandConnection(this.board, this.selection).map((node) => ({ node, kind: node.head === 'via' ? 'via' : 'track' }));
        return;
      case 'Delete':
        if (this.mode === 'select' && this.selection.length === 1 && this.selection[0]!.kind === 'tuning') return this.applyTune('Delete', deletePatternEdit(this.board, this.selection[0]!.node));
        if (this.mode === 'select') this.removeCopper('Delete', selectedCopper(this.board, this.selection));
        return;
      // 熱鍵 7：Tune Length of a Single Track（16-K）；8 差分對長度、9 偏移（16-L）
      case '7':
      case '8':
      case '9':
        if (this.tool.routing) this.tool.stop();
        this.mode = 'tune';
        this.tuneMode = k === '7' ? 'single' : k === '8' ? 'diff_pair' : 'diff_pair_skew';
        this.selection = [];
        return;
      // E：選到 tuning pattern 時開 Tuning Pattern Properties（rec-pcb75 seledit）
      case 'e': {
        const it = this.selection[0];
        if (this.mode !== 'select' || this.selection.length !== 1 || it?.kind !== 'tuning') throw new Error('重播只支援選到 tuning pattern 時的 E');
        const info = readPattern(it.node);
        this.tuneDlg = { target: String(info.settings.target ?? ''), maxAmp: '', field: 'target', all: true, rounded: info.settings.rounded, single: info.settings.singleSided, combo: false, edit: it.node };
        return;
      }
      case 'ctrl+z':
        this.editor.undo();
        this.board = this.doc.shape();
        this.selection = [];
        return;
      case 'shift+Delete':
        if (this.mode === 'select') this.removeCopper('Delete Full Track', fullTrackSelection(this.board, this.selection));
        return;
      case 'Next':
      case 'Prior': {
        const cu = this.board.copperLayers;
        const l = k === 'Next' ? cu[cu.length - 1]! : cu[0]!;
        if (routing) this.tool.switchLayer(l);
        else this.active = l;
        return;
      }
      // + ／ −（16-E，rec-pcb63 plusi、sixopen）：依疊層順序換作用層、到頭繞回；佈線中照 switchLayer 換層或打孔
      case 'plus':
      case 'minus': {
        const cu = this.board.copperLayers;
        const i = cu.indexOf(this.active);
        const l = cu[(i + (k === 'plus' ? 1 : cu.length - 1)) % cu.length]!;
        if (routing) this.tool.switchLayer(l);
        else this.active = l;
        return;
      }
      case 'alt+shift+v':
        if (routing) this.tool.toggleVia('blind');
        return;
      case 'ctrl+v':
        if (routing) this.tool.toggleVia('micro');
        return;
      // 選層打孔：只在佈線中（seli：選取工具時按 < 沒有對話框）
      case 'less':
      case 'alt+less':
        if (routing) this.openSelect(k === 'less' ? 'through' : 'blind');
        return;
      case 'shift+v': {
        const next = nextLayerPair(this.currentPair(), this.presets, this.board.copperLayers);
        if (next) this.pair = next;
        return;
      }
      // 轉角模式（16-C，rec-pcb61）：只在佈線工具裡有作用（pre：選取工具時按 Ctrl+Alt+W 沒有改）
      case 'ctrl+w':
      case 'ctrl+alt+w':
      case 'ctrl+shift+w':
      case 'alt+w':
      case 'ctrl+slash': {
        if (this.mode !== 'track') return;
        const m: Record<string, TrackCornerMode> = { 'ctrl+w': 'mitred45', 'ctrl+alt+w': 'mitred90', 'ctrl+shift+w': 'rounded45', 'alt+w': 'rounded90' };
        this.settings.corner = m[k] ?? nextCornerMode(this.settings.corner);
        this.tool.cornerChanged();
        return;
      }
      // 預定義尺寸（rec-pcb62）：到頭繞回 0＝網路類別；佈線中第一下 W／Shift+W 不換（wr3、wrsw、wrpre），過孔沒有（vr）、
      // 用著自訂尺寸時也沒有（qw）
      case 'w':
      case 'shift+w':
      case 'W': {
        if (routing) {
          this.tool.chooseWidth();
          if (this.sizeKeySession !== this.tool.session) {
            this.sizeKeySession = this.tool.session;
            // 用著 Q 的自訂尺寸時第一下就換（qw）；關掉自動線寬時推定也照換
            if (this.autoWidth && !this.useCustom) return;
          }
        }
        const n = this.trackSizes.length;
        this.trackIdx = (this.trackIdx + (k === 'w' ? 1 : n - 1)) % n;
        this.useCustom = false;
        return;
      }
      case 'apostrophe':
      case 'backslash': {
        const n = this.viaSizes.length;
        this.viaIdx = (this.viaIdx + (k === 'apostrophe' ? 1 : n - 1)) % n;
        this.useCustom = false;
        return;
      }
      // Custom Track/Via Size（Q）：只在佈線工具裡；欄位的初值是上次設的自訂值（qpow：和目前的線寬無關）
      case 'q': {
        if (this.mode !== 'track') return;
        const c = this.custom;
        this.dlg = { f: [String(c.track), String(c.viaDiameter), String(c.viaDrill)], i: 0, all: true };
        return;
      }
      default:
        throw new Error(`重播不支援的鍵：${k}`);
    }
  }
}

/** 板上的 tuning pattern（去掉 uuid 與成員清單、合併空白；成員另外只比個數）。 */
export function tuningItems(root: SList): string[] {
  return root
    .lists()
    .filter(isTuningPattern)
    .map((n) => {
      const members = n.child('members')?.atoms().length ?? 0;
      return `${serialize(n).replace(/\(uuid "[^"]*"\)/g, '').replace(/\(members[^)]*\)/g, '').replace(/\s+/g, ' ').trim()} members=${members}`;
    })
    .sort();
}

/**
 * 不靠排序的比對（調長，16-K）：KiCad 的振幅和我們差幾十 nm，排序後的順序可能不同；每個 want 找一個形狀相同、數字都在
 * tol 內的 got。last_tuning_length 另外容許 lenTol（KiCad 量弧長多算的部分，D16-11）。相同時回傳 want，否則回傳 got。
 */
export function matchItemsLoose(got: string[], want: string[], tol: number, lenTol = tol): string[] {
  if (got.length !== want.length) return got;
  const num = /-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/g;
  const shape = (x: string): string => x.replace(num, '#');
  const left = got.map((g) => ({ g, sh: shape(g), n: g.match(num)?.map(Number) ?? [], used: false }));
  for (const w of want) {
    const sh = shape(w);
    const nw = w.match(num)?.map(Number) ?? [];
    // last_tuning_length 的數字位置
    const li = w.includes('last_tuning_length') ? (w.slice(0, w.indexOf('(last_tuning_length')).match(num)?.length ?? -1) : -1;
    const hit = left.find((x) => !x.used && x.sh === sh && x.n.every((v, k) => Math.abs(v - nw[k]!) <= (k === li ? lenTol : tol) + 1e-12));
    if (!hit) return got;
    hit.used = true;
  }
  return want;
}

/** 板上的走線、弧與過孔（去掉 uuid、合併空白、排序；KiCad 依 uuid 排，順序不比）。 */
export function routedItems(root: SList): string[] {
  return root
    .lists()
    .filter((n) => n.head === 'segment' || n.head === 'via' || n.head === 'arc')
    .map((n) => serialize(n).replace(/\(uuid "[^"]*"\)/g, '').replace(/\s+/g, ' ').trim())
    .sort();
}

/**
 * 兩份 routedItems 相同（數字容許 tol mm 的差：KiCad 的弧中點有時和我們的取整差 1 nm，rec-pcb61 apad）。不同時回傳 got，
 * 讓 toEqual 印出差異；相同時回傳 want。
 */
export function matchItems(got: string[], want: string[], tol = 1.5e-6): string[] {
  if (got.length !== want.length) return got;
  const num = /-?\d+(?:\.\d+)?/g;
  for (let i = 0; i < got.length; i++) {
    const a = got[i]!;
    const b = want[i]!;
    if (a === b) continue;
    if (a.replace(num, '#') !== b.replace(num, '#')) return got;
    const na = a.match(num)!.map(Number);
    const nb = b.match(num)!.map(Number);
    if (na.some((v, k) => Math.abs(v - nb[k]!) > tol)) return got;
  }
  return want;
}

/** KiCad 存出的檔（fixtures/route/<檔名>）裡的走線、弧與過孔。 */
export function expectedItems(file: string): string[] {
  return routedItems(parse(fs.readFileSync(path.join(ROUTE_FIXTURES, file), 'utf8')));
}
