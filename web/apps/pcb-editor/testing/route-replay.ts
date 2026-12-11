// 佈線錄製的重播工具（16-0，測試專用，不打包進 App）：直接讀 KiCad 錄製腳本（scripts/kicad10-ui/dialogs/rec-*.sh）裡
// `run <名稱> '<步驟>'` 的步驟，在同一塊板上用我們的 RouteTool 照做一遍，再和 KiCad 存出的檔比對。
// 步驟和 pcbdraw-lib.sh 相同：start x y（移過去按 X）、move、glide（8 步）、click、dclick、key <xdotool 鍵名>；
// frame／shot／dlg 只截圖，略過；其他（menu、ctx、props…）不支援，丟出錯誤，讓測試知道那個實驗不能重播。
// 螢幕換算：板座標 (X, Y) → (660 + (X − 100)·28.3, 312 + (Y − 95)·28.3) 取整（awk 的 %d），再換回板座標吸附 0.5 mm 格點。
import { BoardDoc, EdaEditor, parse, serialize, type BoardShape, type SList, type Vec2 } from '@webos/eda-core';
import { fs, path } from '@webos/eda-core/testing/env';
import { DEFAULT_ROUTER_SETTINGS, placeViaOps, routeOps, RouteTool, viaPlacement, type CustomTrackVia, type RouterMode, type RouterSettings } from '../route-tool';
import { nextCornerMode, RouteWorld, type TrackCornerMode } from '@webos/pcb-core';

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

/** 讀出錄製腳本的實驗（跟著前面的 PREP='…routedemo.py "…" 參數…' 或 `board 參數` 取 routedemo 的參數）。 */
export function recordedRuns(script: string): RecordedRun[] {
  const text = fs.readFileSync(path.join(REC_DIR, script), 'utf8');
  const runs: RecordedRun[] = [];
  let prep: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^PREP='python3 \/rec\/routedemo\.py "[^"]*"\s*(.*?)\s*>\/dev\/null'$/.exec(line);
    if (m) {
      prep = m[1]!.split(/\s+/).filter(Boolean);
      continue;
    }
    for (const st of splitStatements(line)) {
      const b = /^board(?:\s+(.*))?$/.exec(st);
      if (b) {
        prep = (b[1] ?? '').split(/\s+/).filter(Boolean);
        continue;
      }
      const r = /^run\s+(\S+)\s+(['"])([\s\S]*)\2$/.exec(st);
      if (r) runs.push({ script, name: r[1]!, steps: splitStatements(r[3]!), prep: [...prep] });
    }
  }
  return runs;
}

/**
 * routedemo 的板種類與專案檔：base[-種類][-zone].kicad_pcb 是 KiCad 存過的起點（zone：obst 加一塊覆銅，rec-pcb59），
 * rules[-種類].kicad_pro 是 rules 版的專案檔（rules-sizes：再加預定義線寬 0.25／0.5／0.8 與兩種過孔，rec-pcb62）。
 */
export function baseFiles(prep: readonly string[]): { board: string; project: string | null } {
  const kind = prep.find((a) => a === 'obst' || a === 'quad' || a === 'diff');
  const zone = prep.includes('zone') ? '-zone' : '';
  return {
    board: path.join(ROUTE_FIXTURES, kind ? `base-${kind}${zone}.kicad_pcb` : 'base.kicad_pcb'),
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
  mode: 'select' | 'track' | 'via' = 'select';
  at: Vec2 = { x: 100, y: 100 };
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
      autoTrackWidth: () => this.autoWidth,
      commit: (label, fn) => {
        this.editor.history.transaction(label, () => fn(routeOps(this.editor, this.doc.root, label, this.board.copperLayers)));
        this.board = this.doc.shape();
      },
      undo: () => {
        this.editor.undo();
        this.board = this.doc.shape();
      },
      postureRadius: () => 50 / 28.3,
      world: () => {
        if (this.world?.board !== this.board) this.world = { board: this.board, w: new RouteWorld(this.board, this.project) };
        return this.world.w;
      },
      changed: () => undefined,
    });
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
      case 'move':
        this.moveTo(n[0]!, n[1]!);
        return;
      case 'glide':
        for (let i = 1; i <= 8; i++) this.moveTo(n[0]! + ((n[2]! - n[0]!) * i) / 8, n[1]! + ((n[3]! - n[1]!) * i) / 8);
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
        this.setMode(quoted(s.slice(4)));
        return;
      case 'frame':
      case 'shot':
      case 'dlg':
      case 'sleep':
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
      case 'ctxdo':
        // 路徑用 / 分隔；KiCad 的標籤本身有 / 時（Select Track/Via Width）錄製腳本改用「 > 」分隔
        this.menuItem((quoted(s)[0] ?? '').split(' > ').join('/'));
        return;
      // 直接用 xdotool 點螢幕：只認得工具列的 Automatically select track width (226,100)（rec-pcb62 wnoauto）
      case 'xdotool':
        if (args[0] === 'mousemove') this.screen = [n[1]!, n[2]!];
        else if (args[0] === 'click' && this.screen?.[0] === 226 && this.screen[1] === 100) this.autoWidth = !this.autoWidth;
        else throw new Error(`重播不支援的步驟：${s}`);
        return;
      // 對話框裡打字（rec-pcb62 qset）：全選時取代，否則接在後面
      case 'typ': {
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

  private moveTo(x: number, y: number): void {
    this.at = cursorAt(x, y);
    if (this.mode === 'track' && this.tool.routing) this.tool.move(this.at);
  }

  private click(): void {
    if (this.mode === 'track') {
      if (this.tool.routing) this.tool.click(this.at);
      else this.tool.begin(this.at);
    } else if (this.mode === 'via') {
      const v = viaPlacement(this.board, this.project, this.at, this.viaOverride());
      this.editor.history.transaction('Place Via', () => placeViaOps(routeOps(this.editor, this.doc.root, 'Place Via', this.board.copperLayers), this.board, v));
      this.board = this.doc.shape();
    } else throw new Error('重播不支援沒有工具時的點選');
  }

  /** 佈線工具右鍵選單 Select Track/Via Width 的一項（main.ts 的 openRouterMenu）。 */
  private menuItem(p: string): void {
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
    const routing = this.mode === 'track' && this.tool.routing;
    switch (k) {
      case 'x':
        this.mode = 'track';
        if (!this.tool.routing) this.tool.begin(this.at);
        return;
      case 'ctrl+shift+x':
        if (this.tool.routing) this.tool.stop();
        this.mode = 'via';
        return;
      case 'Escape':
        if (this.mode === 'via') this.mode = 'select';
        else if (this.mode === 'track' && !this.tool.cancel()) this.mode = 'select';
        return;
      case 'v':
        if (routing) this.tool.toggleVia();
        else this.active = this.active === 'F.Cu' ? 'B.Cu' : 'F.Cu';
        return;
      case 'slash':
        if (routing) this.tool.togglePosture();
        return;
      case 'BackSpace':
        if (routing) this.tool.undoLast();
        return;
      case 'Next':
      case 'Prior': {
        const l = k === 'Next' ? 'B.Cu' : 'F.Cu';
        if (routing) this.tool.switchLayer(l);
        else this.active = l;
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
