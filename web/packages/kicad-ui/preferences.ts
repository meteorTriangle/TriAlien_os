// KiCad 10.0.8 的偏好設定對話框（Preferences → Preferences…，Ctrl+,）與快捷鍵清單（Help → List Hotkeys，Ctrl+F1）（PARITY §3.2；D12A-35）。
// 目前只有 Hotkeys 頁可用，其他頁顯示「尚未支援」。版面、文字與操作照 KiCad 10.0.8 的執行畫面：
//   - 左側頁面樹（PREFERENCES_PAGES），目前編輯器的群組展開；
//   - Hotkeys 頁：篩選框「Type filter text」、Command (double-click to edit)／Hotkey／Alternate／Description 四欄的樹狀清單、
//     Undo All Changes、Import Hotkeys...；底部 Reset Hotkeys to Defaults、Open Preferences Directory、Cancel、OK；
//   - 雙擊指令列開 Set Hotkey；右鍵選單（HOTKEY_CONTEXT_MENU）；指定的鍵已有其他指令使用時問「Hotkey conflict」。
// 修改按 OK 才生效（HotkeyEditor.apply），寫進與編輯器共用的 kicad.hotkeys 設定，原理圖與符號編輯器都會立即套用。
import { FP_EDITING_SPEC, footprintDefaultsPageSpec, footprintDefaultsStore, fpEditingStore, graphicDefaultsStore, graphicsDefaultsPageSpec } from './fp-prefs';
import { parseCombo, type Settings, type Shortcuts } from '@webos/settings';
import type { ActionManager } from './actions';
import { COMMON_SPEC, MAINTENANCE_SPEC, commonPrefsStore, maintenanceHandlers, watchCommonPrefs } from './common-spec';
import { ContextMenu } from './context-menu';
import { mousePrefsStore, type MousePrefsStore } from './mouse-prefs';
import { mousePrefsPage } from './preferences-mouse';
import { FP_GRID_PROFILE, PCB_GRID_PROFILE, SCH_GRID_PROFILE, gridsPage, gridPrefsStore, type FpOverrideKey, type GridProfile, type GridPrefsStore, type PcbOverrideKey } from './grid-prefs';
import { toolbarPrefsStore, toolbarsPage, type ToolbarDefaults, type ToolbarPrefsStore } from './toolbar-prefs';
import { formPage, formStore, type FormSpec, type FormStore } from './form-page';
import { boardColorItems, colorThemeStore, fpColorItems, mergeColorSettings, cssColor, parseColor, rgbHex, type BoardColorItem, type ColorThemeStore, type KiCadColorTheme, type Rgba } from './color-theme';
import { boardColorsPage, schematicColorsPage, symbolColorsPage } from './colors-page';
import { PCBNEW_TOOLBARS } from './pcbnew';
import { FPEDIT_TOOLBARS } from './fpedit';
import { userLayersPageSpec, userLayersStore, type UserLayersStore } from './user-layers';
import { fieldTemplatesPage, fieldTemplatesStore, type FieldTemplatesStore } from './field-templates';
import { EESCHEMA_TOOLBARS } from './eeschema';
import { FP_DISPLAY_SPEC, FP_ORIGINS_SPEC, PCB_DISPLAY_SPEC, PCB_EDITING_SPEC, PCB_ORIGINS_SPEC, SCH_DISPLAY_SPEC, SCH_EDITING_SPEC, SYM_DISPLAY_SPEC, SYM_EDITING_SPEC } from './prefs-specs';
import { SYMEDIT_TOOLBARS } from './symedit';
import { HOTKEY_CONTEXT_MENU, HotkeyEditor, actionInfo, createHotkeyStore, kicadKeyText, type HotkeyRow } from './hotkeys';
import { normLabel, type MenuEntry } from './menu-data';
import { UNSUPPORTED_TITLE, childPath, el, type DynamicItem } from './popup';

/** 一個偏好設定頁：create 在對話框開啟時呼叫；reset 是「Reset … to Defaults」；commit 在按 OK 時寫回設定。 */
export interface PrefsPageSpec {
  create(): { el: HTMLElement; reset(): void; commit(): void };
}

/**
 * Grids 頁（原理圖與符號編輯器共用版面；PCB 與封裝編輯器給自己的 profile）。新增／編輯格點都用 Grid Settings 對話框，
 * 單位跟著 profile（原理圖與符號編輯器是 mils，rec-pcb50 sch-addgrid／sch-editgrid）。
 */
export function gridsPageSpec(store: GridPrefsStore): PrefsPageSpec;
export function gridsPageSpec<K extends string>(store: GridPrefsStore<K>, profile: GridProfile<K>): PrefsPageSpec;
export function gridsPageSpec(store: GridPrefsStore<never>, prof?: unknown): PrefsPageSpec {
  const profile = (prof ?? SCH_GRID_PROFILE) as GridProfile<never>;
  return {
    create() {
      const unit = profile.unit === 'mm' ? 'mm' : 'mils';
      const p = gridsPage(store.get(), { ask: (_t, initial) => gridSettingsDialog(initial, unit), current: store.current?.() }, profile);
      return { el: p.el, reset: p.reset, commit: () => store.set(p.value()) };
    },
  };
}

/**
 * Grid Settings 對話框（KiCad 10.0.8 各編輯器 Grids 頁的 ＋／✎，rec-pcb47 pcbprefs3-addgrid、rec-pcb50 sch-addgrid／sch-editgrid：
 * 259×207，Name (optional)、X、Linked、Y、Cancel／OK）。回傳 `"<X> <單位>"`，null＝取消。WebOS 的格點是正方形、沒有名稱：
 * Name 與 Linked 停用（說明在提示）。KiCad 打開時 X 是目前的格點（新增時 0），勾著 Linked 的 Y 一律顯示停用的 0。
 */
export function gridSettingsDialog(initial: string, unit: 'mm' | 'mils'): Promise<string | null> {
  return new Promise((resolve) => {
    let m: Modal | null = null;
    const finish = (r: string | null) => {
      m?.close();
      resolve(r);
    };
    m = modal('Grid Settings', 'kui-gridset', () => finish(null));
    const num = (/^\s*([0-9]*\.?[0-9]+)/.exec(initial) ?? [])[1] ?? '0';
    const name = el('input', 'kd-text') as HTMLInputElement;
    name.disabled = true;
    name.title = 'Named grids are not supported yet.';
    const x = el('input', 'kd-text') as HTMLInputElement;
    x.value = num;
    const y = el('input', 'kd-text') as HTMLInputElement;
    y.value = '0';
    y.disabled = true;
    const linked = el('input', '') as HTMLInputElement;
    linked.type = 'checkbox';
    linked.checked = true;
    linked.disabled = true;
    const linkedRow = el('label', 'kui-gridset-linked');
    linkedRow.title = 'Grids with different X and Y sizes are not supported yet.';
    linkedRow.append(linked, el('span', '', 'Linked'));
    const ok = (): void => finish(`${x.value.trim()} ${unit}`);
    x.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        ok();
      }
    });
    const grid = el('div', 'kui-gridset-grid');
    grid.append(
      el('span', 'kui-gridset-lead', 'Name:'), name, el('span', '', '(optional)'),
      el('span', 'kui-gridset-lead', 'X:'), x, el('span', '', unit),
      el('span', ''), linkedRow, el('span', ''),
      el('span', 'kui-gridset-lead', 'Y:'), y, el('span', '', unit),
    );
    const bar = el('div', 'kui-dialog-buttons');
    bar.append(el('span', 'kui-spacer'), button('Cancel', () => finish(null)), button('OK', ok));
    m.body.append(grid, bar);
    x.focus();
    x.select();
  });
}

/** 以 FormSpec 描述的頁面（Display Options、Editing Options）。 */
export function formPageSpec(store: FormStore, spec: FormSpec): PrefsPageSpec {
  return {
    create() {
      const p = formPage(spec, store.get());
      return { el: p.el, reset: p.reset, commit: () => store.set(p.value()) };
    },
  };
}

/** Toolbars 頁。 */
/** 色彩選擇小視窗（色盤＋透明度）；null＝取消。 */
export function pickColor(title: string, initial: Rgba): Promise<Rgba | null> {
  return new Promise((resolve) => {
    let m: Modal | null = null;
    const finish = (r: Rgba | null) => {
      m?.close();
      resolve(r);
    };
    m = modal(title, 'kui-pickcolor', () => finish(null));
    const color = el('input', '') as HTMLInputElement;
    color.type = 'color';
    color.name = 'color';
    color.value = rgbHex(initial);
    const alpha = el('input', '') as HTMLInputElement;
    alpha.type = 'range';
    alpha.name = 'alpha';
    alpha.min = '0';
    alpha.max = '100';
    alpha.value = String(Math.round(initial.a * 100));
    const pct = el('span', 'kui-pickcolor-pct', `${alpha.value}%`);
    const chip = el('span', 'kui-swatch-chip kui-pickcolor-chip');
    const read = (): Rgba => {
      const c = parseColor(color.value)!;
      return { ...c, a: Number(alpha.value) / 100 };
    };
    const sync = (): void => {
      pct.textContent = `${alpha.value}%`;
      chip.style.setProperty('--c', cssColor(read()));
    };
    color.addEventListener('input', sync);
    alpha.addEventListener('input', sync);
    sync();
    const row = el('div', 'kui-pickcolor-row');
    row.append(el('span', '', 'Color:'), color, chip);
    const row2 = el('div', 'kui-pickcolor-row');
    row2.append(el('span', '', 'Opacity:'), alpha, pct);
    const bar = el('div', 'kui-dialog-buttons');
    bar.append(el('span', 'kui-spacer'), button('Cancel', () => finish(null)), button('OK', () => finish(read())));
    m.body.append(row, row2, bar);
    m.dlg.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        finish(read());
      }
    });
    color.focus();
  });
}

export function colorsPageSpec(store: ColorThemeStore): PrefsPageSpec {
  return {
    create() {
      const before = store.get();
      const p = schematicColorsPage(before, { ask: (t, i) => askText(t, i, 'Theme name:', ''), pick: pickColor });
      return { el: p.el, reset: p.reset, commit: () => store.set(mergeColorSettings(store.get(), before, p.value())) };
    },
  };
}

export function symbolColorsPageSpec(store: ColorThemeStore): PrefsPageSpec {
  return {
    create() {
      const p = symbolColorsPage(store.get());
      return { el: p.el, reset: p.reset, commit: () => store.set({ ...store.get(), symTheme: p.value().symTheme }) };
    },
  };
}

export function toolbarsPageSpec(store: ToolbarPrefsStore, defaults: ToolbarDefaults): PrefsPageSpec {
  return {
    create() {
      const p = toolbarsPage({ defaults, initial: store.get() });
      return { el: p.el, reset: p.reset, commit: () => store.set(p.value()) };
    },
  };
}

/** Field Name Templates 頁（只有原理圖編輯器有）。 */
export function fieldTemplatesPageSpec(store: FieldTemplatesStore): PrefsPageSpec {
  return {
    create() {
      const p = fieldTemplatesPage(store.get());
      return { el: p.el, reset: p.reset, commit: () => store.set(p.value()) };
    },
  };
}

/** PCB 編輯器的 Colors 頁：`items` 帶板上的自訂層名稱；`preview` 是編輯器畫的示範板。 */
export function pcbColorsPageSpec(store: ColorThemeStore, o: { items?: () => readonly BoardColorItem[]; preview?: (theme: KiCadColorTheme) => HTMLElement; editor?: 'pcb' | 'fp' } = {}): PrefsPageSpec {
  return {
    create() {
      const items = o.items?.() ?? (o.editor === 'fp' ? fpColorItems() : boardColorItems());
      const before = store.get();
      const p = boardColorsPage(before, { ask: (t, i) => askText(t, i, 'Theme name:', ''), pick: pickColor, items, preview: o.preview, editor: o.editor });
      return { el: p.el, reset: p.reset, commit: () => store.set(mergeColorSettings(store.get(), before, p.value())) };
    },
  };
}

/** PCB 編輯器的偏好設定（Display Options、Editing Options、Origins & Axes、Grids）存放處。 */
export interface PcbPrefsStores {
  display: FormStore;
  editing: FormStore;
  origins: FormStore;
  grids: GridPrefsStore<PcbOverrideKey>;
  toolbars: ToolbarPrefsStore;
  colors: ColorThemeStore;
}

export function pcbPrefsStores(settings: Settings): PcbPrefsStores {
  return {
    display: formStore(settings, 'kicad.pcb.display', PCB_DISPLAY_SPEC),
    editing: formStore(settings, 'kicad.pcb.editing', PCB_EDITING_SPEC),
    origins: formStore(settings, 'kicad.pcb.origins', PCB_ORIGINS_SPEC),
    grids: gridPrefsStore(settings, 'kicad.pcb.grids', PCB_GRID_PROFILE),
    toolbars: toolbarPrefsStore(settings, 'kicad.pcb.toolbars', PCB_TOOLBAR_DEFAULTS),
    colors: colorThemeStore(settings),
  };
}

/** PCB 編輯器的六個偏好設定頁（Colors 的 `colors` 選項見 pcbColorsPageSpec）。 */
export function pcbEditorPages(s: PcbPrefsStores, colors: Parameters<typeof pcbColorsPageSpec>[1] = {}): Record<string, PrefsPageSpec> {
  return {
    'PCB Editor/Display Options': formPageSpec(s.display, PCB_DISPLAY_SPEC),
    'PCB Editor/Grids': gridsPageSpec(s.grids, PCB_GRID_PROFILE),
    'PCB Editor/Origins & Axes': formPageSpec(s.origins, PCB_ORIGINS_SPEC),
    'PCB Editor/Editing Options': formPageSpec(s.editing, PCB_EDITING_SPEC),
    'PCB Editor/Colors': pcbColorsPageSpec(s.colors, colors),
    'PCB Editor/Toolbars': toolbarsPageSpec(s.toolbars, PCB_TOOLBAR_DEFAULTS),
  };
}

/** PCB 編輯器的預設工具列（rec-pcb2 讓 KiCad 寫出的 pcbnew 工具列 JSON）。 */
/** 封裝編輯器的偏好設定（Display Options、Grids、Origins & Axes、Colors、Toolbars、User Layer Names）存放處。 */
export interface FpPrefsStores {
  display: FormStore;
  origins: FormStore;
  grids: GridPrefsStore<FpOverrideKey>;
  toolbars: ToolbarPrefsStore;
  colors: ColorThemeStore;
  userLayers: UserLayersStore;
}

export function fpPrefsStores(settings: Settings): FpPrefsStores {
  return {
    display: formStore(settings, 'kicad.fp.display', FP_DISPLAY_SPEC),
    origins: formStore(settings, 'kicad.fp.origins', FP_ORIGINS_SPEC),
    grids: gridPrefsStore(settings, 'kicad.fp.grids', FP_GRID_PROFILE),
    toolbars: toolbarPrefsStore(settings, 'kicad.fp.toolbars', FP_TOOLBAR_DEFAULTS),
    colors: colorThemeStore(settings),
    userLayers: userLayersStore(settings),
  };
}

/** 封裝編輯器 KiCad 樹上的九頁（Editing Options、Footprint Defaults、Graphics Defaults 的存放在 fp-prefs）。 */
export function fpEditorPages(settings: Settings, s: FpPrefsStores = fpPrefsStores(settings)): Record<string, PrefsPageSpec> {
  return {
    'Footprint Editor/Display Options': formPageSpec(s.display, FP_DISPLAY_SPEC),
    'Footprint Editor/Grids': gridsPageSpec(s.grids, FP_GRID_PROFILE),
    'Footprint Editor/Origins & Axes': formPageSpec(s.origins, FP_ORIGINS_SPEC),
    'Footprint Editor/Editing Options': formPageSpec(fpEditingStore(settings), FP_EDITING_SPEC),
    'Footprint Editor/Colors': pcbColorsPageSpec(s.colors, { editor: 'fp' }),
    'Footprint Editor/Toolbars': toolbarsPageSpec(s.toolbars, FP_TOOLBAR_DEFAULTS),
    'Footprint Editor/Footprint Defaults': footprintDefaultsPageSpec(footprintDefaultsStore(settings)),
    'Footprint Editor/Graphics Defaults': graphicsDefaultsPageSpec(graphicDefaultsStore(settings)),
    'Footprint Editor/User Layer Names': userLayersPageSpec(s.userLayers),
  };
}

/** 封裝編輯器的預設工具列（KiCad 的 Toolbars 頁：Left、Right、Top main）。 */
export const FP_TOOLBAR_DEFAULTS: ToolbarDefaults = { Left: FPEDIT_TOOLBARS.LEFT, Right: FPEDIT_TOOLBARS.RIGHT, 'Top main': FPEDIT_TOOLBARS.TOP_MAIN };

export const PCB_TOOLBAR_DEFAULTS: ToolbarDefaults = { Left: PCBNEW_TOOLBARS.LEFT, Right: PCBNEW_TOOLBARS.RIGHT, 'Top main': PCBNEW_TOOLBARS.TOP_MAIN, 'Top auxiliary': PCBNEW_TOOLBARS.TOP_AUX ?? [] };

/** 原理圖編輯器與符號編輯器的預設工具列（Preferences › Toolbars 與各編輯器共用，兩邊不會各寫一份而不同步）。 */
export const SCH_TOOLBAR_DEFAULTS: ToolbarDefaults = { Left: EESCHEMA_TOOLBARS.LEFT, Right: EESCHEMA_TOOLBARS.RIGHT, 'Top main': EESCHEMA_TOOLBARS.TOP_MAIN };
export const SYM_TOOLBAR_DEFAULTS: ToolbarDefaults = { Left: SYMEDIT_TOOLBARS.LEFT, Right: SYMEDIT_TOOLBARS.RIGHT, 'Top main': SYMEDIT_TOOLBARS.TOP_MAIN };

/**
 * 原理圖與符號編輯器的偏好設定頁（直接讀寫使用者設定）。KiCad 的偏好設定是全域的，從專案管理員、封裝編輯器或 PCB 編輯器
 * 開啟也能改這些頁；開著的編輯器視窗在下次開啟（或重新載入設定）時套用。編輯器自己開啟時會用自己的頁面（改完立即重畫）取代這裡的。
 */
export function sharedEditorPages(settings: Settings): Record<string, PrefsPageSpec> {
  const colors = colorThemeStore(settings);
  return {
    'Symbol Editor/Display Options': formPageSpec(formStore(settings, 'kicad.sym.display', SYM_DISPLAY_SPEC), SYM_DISPLAY_SPEC),
    'Symbol Editor/Grids': gridsPageSpec(gridPrefsStore(settings, 'kicad.sym.grids')),
    'Symbol Editor/Editing Options': formPageSpec(formStore(settings, 'kicad.sym.editing', SYM_EDITING_SPEC), SYM_EDITING_SPEC),
    'Symbol Editor/Colors': symbolColorsPageSpec(colors),
    'Symbol Editor/Toolbars': toolbarsPageSpec(toolbarPrefsStore(settings, 'kicad.sym.toolbars', SYM_TOOLBAR_DEFAULTS), SYM_TOOLBAR_DEFAULTS),
    'Schematic Editor/Display Options': formPageSpec(formStore(settings, 'kicad.sch.display', SCH_DISPLAY_SPEC), SCH_DISPLAY_SPEC),
    'Schematic Editor/Grids': gridsPageSpec(gridPrefsStore(settings)),
    'Schematic Editor/Editing Options': formPageSpec(formStore(settings, 'kicad.sch.editing', SCH_EDITING_SPEC), SCH_EDITING_SPEC),
    'Schematic Editor/Colors': colorsPageSpec(colors),
    'Schematic Editor/Toolbars': toolbarsPageSpec(toolbarPrefsStore(settings, 'kicad.sch.toolbars', SCH_TOOLBAR_DEFAULTS), SCH_TOOLBAR_DEFAULTS),
    'Schematic Editor/Field Name Templates': fieldTemplatesPageSpec(fieldTemplatesStore(settings)),
    ...fpEditorPages(settings),
    ...pcbEditorPages(pcbPrefsStores(settings)),
  };
}

export interface PrefsPage {
  name: string;
  children?: readonly string[];
}

/** 偏好設定左側的頁面樹（KiCad 10.0.8，由執行畫面抄錄：見 kicad10/README.md）。 */
export const PREFERENCES_PAGES: readonly PrefsPage[] = [
  { name: 'Common' },
  { name: 'Mouse and Touchpad' },
  { name: 'SpaceMouse' },
  { name: 'Hotkeys' },
  { name: 'Version Control' },
  { name: 'Symbol Editor', children: ['Display Options', 'Grids', 'Editing Options', 'Colors', 'Toolbars'] },
  { name: 'Schematic Editor', children: ['Display Options', 'Grids', 'Editing Options', 'Colors', 'Toolbars', 'Field Name Templates', 'Data Sources', 'Simulator'] },
  {
    name: 'Footprint Editor',
    children: ['Display Options', 'Grids', 'Origins & Axes', 'Editing Options', 'Colors', 'Toolbars', 'Footprint Defaults', 'Graphics Defaults', 'User Layer Names'],
  },
  { name: 'PCB Editor', children: ['Display Options', 'Grids', 'Origins & Axes', 'Editing Options', 'Colors', 'Toolbars', 'Plugins'] },
  { name: '3D Viewer', children: ['General', 'Toolbars', 'Realtime Renderer', 'Raytracing Renderer'] },
  { name: 'Gerber Viewer', children: ['Display Options', 'Colors', 'Toolbars', 'Grids', 'Excellon Options'] },
  { name: 'Drawing Sheet Editor', children: ['Display Options', 'Grids', 'Colors', 'Toolbars'] },
  { name: 'Packages and Updates' },
  { name: 'Plugins' },
  { name: 'Maintenance' },
];

/** 已實作的頁面（頁面的路徑：群組/子頁）。 */
const SUPPORTED_PAGES = new Set(['Hotkeys']);

/** Set Hotkey 的結果：新的鍵、''＝Clear assigned hotkey、null＝取消。 */
export type SetHotkeyResult = string | null;

function button(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = el('button', `kui-btn ${cls}`.trim(), label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

function unsupportedButton(label: string): HTMLButtonElement {
  const b = button(label, () => undefined);
  b.disabled = true;
  b.title = UNSUPPORTED_TITLE;
  return b;
}

interface Modal {
  dlg: HTMLDialogElement;
  body: HTMLElement;
  /** 關閉並移除（只做一次）。 */
  close(): void;
}

/**
 * KiCad 式的 modal 對話框（標題列＋內容）。Esc 呼叫 onCancel；瀏覽器自己關掉對話框時（例如連按 Esc）也當作取消。
 * 巢狀的對話框放在 document.body，不放在上層對話框裡，按鍵才不會傳到上層。
 */
function modal(title: string, cls: string, onCancel: () => void): Modal {
  const dlg = el('dialog', `kui-dialog ${cls}`);
  dlg.setAttribute('aria-label', title);
  const body = el('div', 'kui-dialog-body');
  dlg.append(el('div', 'kui-dialog-title', title), body);
  let done = false;
  const m: Modal = {
    dlg,
    body,
    close() {
      if (done) return;
      done = true;
      if (dlg.open) dlg.close();
      dlg.remove();
    },
  };
  dlg.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    onCancel();
  });
  dlg.addEventListener('close', () => {
    if (!done) onCancel();
  });
  document.body.append(dlg);
  dlg.showModal();
  return m;
}

/** 單行文字輸入的小對話框（新增／編輯格點用）；null＝取消。 */
export function askText(title: string, initial: string, label = 'Grid size:', placeholder = 'e.g. 50 mils, 1.27 mm'): Promise<string | null> {
  return new Promise((resolve) => {
    let m: Modal | null = null;
    const finish = (r: string | null) => {
      m?.close();
      resolve(r);
    };
    m = modal(title, 'kui-asktext', () => finish(null));
    const input = el('input', 'kd-text') as HTMLInputElement;
    input.value = initial;
    input.placeholder = placeholder;
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') {
        ev.preventDefault();
        finish(input.value);
      }
    });
    const bar = el('div', 'kui-dialog-buttons');
    bar.append(el('span', 'kui-spacer'), button('Cancel', () => finish(null)), button('OK', () => finish(input.value)));
    m.body.append(el('div', '', label), input, bar);
    input.focus();
    input.select();
  });
}

/** Set Hotkey 對話框（KiCad 的 HK_PROMPT_DIALOG）：按下新的鍵、Esc 取消、或 Clear assigned hotkey。 */
export function setHotkeyDialog(command: string, current: string, mac = false): Promise<SetHotkeyResult> {
  return new Promise((resolve) => {
    let m: Modal | null = null;
    const finish = (r: SetHotkeyResult) => {
      m?.close();
      resolve(r);
    };
    m = modal('Set Hotkey', 'kui-sethk', () => finish(null));
    const grid = el('div', 'kui-sethk-grid');
    grid.append(el('span', '', 'Command:'), el('b', '', command), el('span', '', 'Current key:'), el('b', '', current));
    const clear = button('Clear assigned hotkey', () => finish(''));
    m.body.append(el('p', 'kui-sethk-prompt', 'Press a new hotkey, or press Esc to cancel...'), el('hr', 'kui-sethk-sep'), grid, el('div', 'kui-sethk-buttons'));
    m.body.lastElementChild!.append(clear);
    m.dlg.tabIndex = -1;
    // 對話框本身拿焦點：Return、Space、Tab 也是可以指定的鍵，不能讓按鈕先處理
    m.dlg.focus();
    m.dlg.addEventListener(
      'keydown',
      (ev) => {
        ev.stopPropagation();
        if (ev.isComposing) return;
        ev.preventDefault();
        if (ev.key === 'Escape' && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey) return finish(null);
        const text = kicadKeyText(ev, mac);
        if (text && parseCombo(text, 'other', true)) finish(text);
      },
      true,
    );
  });
}

/**
 * KiCad 10 的快捷鍵衝突提示：兩個綁定都保留，由使用者決定是否繼續。
 * @param name 已使用這個鍵的指令（KiCad 用動作的 friendly name，例如 'Open...'）
 */
export function confirmHotkeyConflict(key: string, name: string, section: string): Promise<boolean> {
  return new Promise((resolve) => {
    let m: Modal | null = null;
    const finish = (yes: boolean) => {
      m?.close();
      resolve(yes);
    };
    m = modal('Hotkey conflict', 'kui-confirm', () => finish(false));
    const bar = el('div', 'kui-dialog-buttons');
    const no = button('No', () => finish(false));
    const yes = button('Yes', () => finish(true));
    bar.append(el('span', 'kui-spacer'), no, yes);
    m.body.append(el('p', 'kui-confirm-text', `'${key}' is already assigned to '${name}' in section '${section}'. Both bindings are kept, but only one runs per key press. Continue?`), bar);
    yes.focus();
  });
}

/** 瀏覽器的檔案選擇（Import Hotkeys... 的預設來源）。 */
function pickLocalFile(accept: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = el('input', '');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      f.text().then(resolve, () => resolve(null));
    });
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

export interface HotkeysPanelOptions {
  /** 右鍵選單用（選單項目都由清單提供，不會執行動作）。 */
  actions: ActionManager;
  /** Help → List Hotkeys：欄位標題是「Command」，不能雙擊或按右鍵修改。 */
  readOnly?: boolean;
  /** macOS：Cmd 寫成 Ctrl（與 KiCad 相同）。 */
  mac?: boolean;
  /** Import Hotkeys... 讀入的檔案內容（取消時 null）；預設用瀏覽器的檔案選擇。 */
  importFile?(): Promise<string | null>;
  /** 顯示訊息（匯入結果等）。 */
  notify?(text: string): void;
  /** 動作的 KiCad friendly name（衝突訊息用；清單中的名稱去掉了結尾的 ...，選單文字保留）。 */
  friendlyName?(id: string): string | undefined;
}

/** Hotkeys 頁（KiCad 的 PANEL_HOTKEYS_EDITOR＋WIDGET_HOTKEY_LIST）。 */
export class HotkeysPanel {
  readonly el: HTMLElement;
  /** Undo All Changes、Import Hotkeys...（Hotkey List 對話框把它們放在 Cancel／OK 那一列）。 */
  readonly buttons: HTMLButtonElement[];
  private filter: HTMLInputElement;
  private list: HTMLElement;
  private tbody: HTMLTableSectionElement;
  private collapsed = new Set<string>();
  private selected: string | null = null;
  /** 目前顯示的列（依顯示順序；鍵盤上下移動用）。 */
  private shown: { key: string; row: HotkeyRow | null; section: string }[] = [];
  private ctx: ContextMenu;

  constructor(
    readonly editor: HotkeyEditor,
    private opts: HotkeysPanelOptions,
    container: () => HTMLElement,
  ) {
    this.ctx = new ContextMenu(opts.actions, {}, container);
    this.el = el('div', 'kui-hk');
    const search = el('div', 'kui-hk-filter');
    this.filter = el('input', 'kui-hk-filter-input');
    this.filter.type = 'search';
    if (!opts.readOnly) this.filter.placeholder = 'Type filter text';
    this.filter.setAttribute('aria-label', 'Filter');
    this.filter.addEventListener('input', () => this.render());
    search.append(el('span', 'kui-hk-filter-icon', '⌕'), this.filter);

    const table = el('table', 'kui-hk-table');
    table.setAttribute('role', 'treegrid');
    const head = el('tr', '');
    for (const t of [opts.readOnly ? 'Command' : 'Command (double-click to edit)', 'Hotkey', 'Alternate', 'Description']) head.append(el('th', '', t));
    const thead = el('thead', '');
    thead.append(head);
    this.tbody = el('tbody', '');
    table.append(thead, this.tbody);
    this.list = el('div', 'kui-hk-list');
    this.list.tabIndex = 0;
    this.list.append(table);
    this.wire();

    this.buttons = [
      button('Undo All Changes', () => {
        this.editor.undoAll();
        this.render();
      }),
      button('Import Hotkeys...', () => void this.importHotkeys()),
    ];
    this.el.append(search, this.list);
    if (!opts.readOnly) {
      const bar = el('div', 'kui-hk-buttons');
      bar.append(...this.buttons);
      this.el.append(bar);
    }
    this.render();
  }

  focusFilter(): void {
    this.filter.focus();
  }

  close(): void {
    this.ctx.close();
  }

  render(): void {
    const frag = document.createDocumentFragment();
    this.shown = [];
    for (const s of this.editor.sections(this.filter.value)) {
      const open = s.rows.length > 0 && !this.collapsed.has(s.name);
      const key = `section:${s.name}`;
      const tr = el('tr', 'kui-hk-section');
      tr.dataset.key = key;
      if (s.rows.length) tr.setAttribute('aria-expanded', String(open));
      const td = el('td', '');
      td.colSpan = 4;
      td.append(el('span', 'kui-hk-twisty', s.rows.length ? (open ? '▾' : '▸') : ''), el('span', '', s.name));
      tr.append(td);
      if (key === this.selected) tr.classList.add('selected');
      frag.append(tr);
      this.shown.push({ key, row: null, section: s.name });
      if (!open) continue;
      for (const r of s.rows) {
        const rk = r.id ?? `readonly:${s.name}:${r.label}`;
        const row = el('tr', 'kui-hk-row');
        row.dataset.key = rk;
        if (!r.id) row.classList.add('readonly');
        if (rk === this.selected) row.classList.add('selected');
        row.append(el('td', 'kui-hk-cmd', r.label), el('td', '', r.key), el('td', '', r.alt), el('td', 'kui-hk-desc', r.description));
        row.title = r.description;
        frag.append(row);
        this.shown.push({ key: rk, row: r, section: s.name });
      }
    }
    this.tbody.replaceChildren(frag);
  }

  private wire(): void {
    const keyOf = (ev: Event) => ((ev.target as Element).closest('tr[data-key]') as HTMLElement | null)?.dataset.key ?? null;
    this.tbody.addEventListener('click', (ev) => {
      const k = keyOf(ev);
      if (!k) return;
      if (k.startsWith('section:') && (ev.target as Element).closest('.kui-hk-twisty')) this.toggle(k.slice(8));
      this.select(k);
    });
    this.tbody.addEventListener('dblclick', (ev) => {
      const k = keyOf(ev);
      if (!k) return;
      if (k.startsWith('section:')) return this.toggle(k.slice(8));
      void this.edit(k, 0);
    });
    this.tbody.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      const k = keyOf(ev);
      if (!k) return;
      this.select(k);
      this.openMenu(k, ev.clientX, ev.clientY);
    });
    this.list.addEventListener('keydown', (ev) => {
      if (this.ctx.isOpen) return;
      const i = this.shown.findIndex((s) => s.key === this.selected);
      const cur = this.shown[i];
      switch (ev.key) {
        case 'ArrowDown':
        case 'ArrowUp': {
          const n = this.shown[Math.max(0, Math.min(this.shown.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)))];
          if (n) this.select(n.key, true);
          break;
        }
        case 'ArrowLeft':
        case 'ArrowRight':
          if (cur && !cur.row && this.collapsed.has(cur.section) === (ev.key === 'ArrowRight')) this.toggle(cur.section);
          else if (cur?.row && ev.key === 'ArrowLeft') this.select(`section:${cur.section}`, true);
          break;
        case 'Enter':
          if (cur?.row) void this.edit(cur.key, 0);
          else if (cur) this.toggle(cur.section);
          break;
        case 'ContextMenu':
        case 'F10':
          if (ev.key === 'F10' && !ev.shiftKey) return;
          if (cur?.row) {
            const r = this.tbody.querySelector(`tr.selected`)?.getBoundingClientRect();
            this.openMenu(cur.key, r ? r.left + 40 : 0, r ? r.bottom : 0);
          }
          break;
        default:
          return;
      }
      ev.preventDefault();
    });
  }

  private toggle(section: string): void {
    if (this.collapsed.has(section)) this.collapsed.delete(section);
    else this.collapsed.add(section);
    this.render();
  }

  private select(key: string, scroll = false): void {
    this.selected = key;
    for (const tr of this.tbody.querySelectorAll('tr.selected')) tr.classList.remove('selected');
    const tr = [...this.tbody.querySelectorAll<HTMLElement>('tr[data-key]')].find((t) => t.dataset.key === key);
    tr?.classList.add('selected');
    if (scroll) tr?.scrollIntoView({ block: 'nearest' });
  }

  private editable(key: string): boolean {
    return !this.opts.readOnly && !key.startsWith('section:') && !key.startsWith('readonly:') && this.editor.editable(key);
  }

  /** 雙擊／Edit…／Edit Alternate...：Set Hotkey → 衝突確認 → 記到修改中。 */
  async edit(id: string, slot: 0 | 1): Promise<void> {
    if (!this.editable(id)) return;
    const label = actionInfo(id)?.label ?? id;
    const key = await setHotkeyDialog(label, this.editor.get(id)[slot], this.opts.mac);
    if (key === null) return this.list.focus();
    if (key !== '') {
      const c = this.editor.conflict(id, key);
      if (c && !(await confirmHotkeyConflict(key, this.opts.friendlyName?.(c.id) ?? c.label, c.section))) return this.list.focus();
    }
    this.editor.set(id, slot, key);
    this.render();
    this.list.focus();
  }

  private openMenu(key: string, x: number, y: number): void {
    if (!this.editable(key)) return;
    const id = key;
    const [k1, k2] = this.editor.get(id);
    const run = (fn: () => void) => () => {
      fn();
      this.render();
    };
    const items: Record<string, DynamicItem> = {
      Edit: { run: () => void this.edit(id, 0) },
      'Edit Alternate': { run: () => void this.edit(id, 1) },
      'Undo Changes': { run: run(() => this.editor.undo(id)), enabled: this.editor.changed(id) },
      'Clear Assigned Hotkey': { run: run(() => this.editor.set(id, 0, '')), enabled: k1 !== '' },
      'Clear Assigned Alternate': { run: run(() => this.editor.set(id, 1, '')), enabled: k2 !== '' },
      'Restore Defaults': { run: run(() => this.editor.restoreDefault(id)) },
    };
    this.ctx.open(HOTKEY_CONTEXT_MENU, x, y, items);
  }

  private async importHotkeys(): Promise<void> {
    const text = await (this.opts.importFile ? this.opts.importFile() : pickLocalFile('.hotkeys,text/plain'));
    if (text === null) return;
    const res = this.editor.importText(text);
    this.render();
    if (!res.applied) this.opts.notify?.('檔案中沒有可匯入的快捷鍵（需要 KiCad 的 user.hotkeys 格式）。');
    else if (res.invalid.length) this.opts.notify?.(`已匯入 ${res.applied} 個快捷鍵；第 ${res.invalid.join('、')} 行的按鍵無法辨識。`);
  }
}

export interface PreferencesOptions extends Omit<HotkeysPanelOptions, 'readOnly'> {
  /** 全部 KiCad 動作的快捷鍵（createHotkeyStore；與編輯器共用使用者設定）。 */
  store: Shortcuts;
  /** 目前的編輯器：它的群組在頁面樹中展開（KiCad 相同）。 */
  editor: 'Schematic Editor' | 'Symbol Editor' | 'Footprint Editor' | 'PCB Editor';
  /** Common 頁的設定（`commonPrefsStore`）。 */
  common?: FormStore;
  /** 滑鼠與觸控板的設定。 */
  mouse?: MousePrefsStore;
  /** 其他頁面（路徑＝`<編輯器>/<頁名>`）：開啟時建立，按 OK 時 commit。 */
  pages?: Readonly<Record<string, PrefsPageSpec>>;
  /** 一開始顯示的頁面（預設是上次的頁面，第一次是 Hotkeys）。 */
  page?: string;
  /** 對話框關閉後（App 把焦點還給畫布）。 */
  onClose?(): void;
}

/** 同一次執行中記住上次的頁面（KiCad 的 PAGED_DIALOG 也記住）。 */
let lastPage = 'Hotkeys';

const pageLabel = (path: string): string => path.split('/').pop()!;

/** 偏好設定對話框（Preferences → Preferences…，Ctrl+,）。 */
export function openPreferences(opts: PreferencesOptions): { close(): void } {
  const editor = new HotkeyEditor(opts.store);
  const common = opts.common ? formPage(COMMON_SPEC, opts.common.get()) : undefined;
  const mouse = opts.mouse ? mousePrefsPage(opts.mouse.get()) : undefined;
  const extra = Object.entries(opts.pages ?? {}).map(([path, spec]) => [path, spec.create()] as const);
  const maintenance = formPage(MAINTENANCE_SPEC, {}, maintenanceHandlers());
  const pages: Record<string, { el: HTMLElement; reset(): void } | undefined> = { Common: common, 'Mouse and Touchpad': mouse, Maintenance: maintenance, ...Object.fromEntries(extra) };
  const supported = (path: string): boolean => SUPPORTED_PAGES.has(path) || !!pages[path];
  let m: Modal | null = null;
  const finish = (ok: boolean) => {
    if (ok) {
      editor.apply();
      if (common) opts.common!.set(common.value());
      if (mouse) opts.mouse!.set(mouse.value());
      for (const [, p] of extra) p.commit();
    }
    panel.close();
    m?.close();
    opts.onClose?.();
  };
  m = modal('Preferences', 'kui-prefs', () => finish(false));
  const dlg = m.dlg;
  const panel = new HotkeysPanel(editor, opts, () => dlg);
  const expanded = new Set<string>([opts.editor]);
  let page = opts.page ?? lastPage;

  const tree = el('div', 'kui-prefs-tree');
  tree.setAttribute('role', 'tree');
  tree.tabIndex = 0;
  const content = el('div', 'kui-prefs-page');
  const reset = button('', () => {
    if (page === 'Hotkeys') {
      editor.resetAll();
      panel.render();
    } else pages[page]?.reset();
  });
  const openDir = unsupportedButton('Open Preferences Directory');
  const bar = el('div', 'kui-dialog-buttons');
  bar.append(reset, openDir, el('span', 'kui-spacer'), button('Cancel', () => finish(false)), button('OK', () => finish(true)));
  const main = el('div', 'kui-prefs-main');
  main.append(tree, content);
  m.body.append(main, bar);

  /** 頁面樹中可見的項目（依顯示順序）。 */
  const visible = (): { path: string; group?: string }[] =>
    PREFERENCES_PAGES.flatMap((p) => [{ path: p.name, group: p.children ? p.name : undefined }, ...(p.children && expanded.has(p.name) ? p.children.map((c) => ({ path: `${p.name}/${c}` })) : [])]);

  const renderTree = () => {
    tree.replaceChildren();
    for (const p of PREFERENCES_PAGES) {
      const row = (path: string, label: string, level: number, group: boolean) => {
        const r = el('div', `kui-prefs-node level${level}`);
        r.setAttribute('role', 'treeitem');
        r.dataset.path = path;
        if (group) r.setAttribute('aria-expanded', String(expanded.has(path)));
        if (path === page) {
          r.classList.add('selected');
          r.setAttribute('aria-selected', 'true');
        }
        r.append(el('span', 'kui-prefs-twisty', group ? (expanded.has(path) ? '▾' : '▸') : ''), el('span', 'kui-prefs-label', label));
        if (!supported(path) && !group) r.classList.add('unsupported');
        tree.append(r);
      };
      row(p.name, p.name, 0, !!p.children);
      if (p.children && expanded.has(p.name)) for (const c of p.children) row(`${p.name}/${c}`, c, 1, false);
    }
  };

  const show = (path: string) => {
    // 群組本身沒有內容：顯示第一個子頁
    const group = PREFERENCES_PAGES.find((p) => p.name === path && p.children);
    if (group) {
      expanded.add(group.name);
      path = `${group.name}/${group.children![0]}`;
    }
    page = path;
    lastPage = path;
    renderTree();
    reset.textContent = `Reset ${pageLabel(path)} to Defaults`;
    reset.disabled = !supported(path);
    reset.title = reset.disabled ? UNSUPPORTED_TITLE : '';
    if (path === 'Hotkeys') content.replaceChildren(panel.el);
    else if (pages[path]) content.replaceChildren(pages[path]!.el);
    else {
      const note = el('div', 'kui-prefs-unsupported');
      note.append(el('div', 'kui-prefs-unsupported-title', pageLabel(path)), el('div', '', '此頁的設定尚未支援。'));
      content.replaceChildren(note);
    }
  };

  tree.addEventListener('click', (ev) => {
    const node = (ev.target as Element).closest<HTMLElement>('.kui-prefs-node');
    const path = node?.dataset.path;
    if (!path) return;
    const g = PREFERENCES_PAGES.find((p) => p.name === path && p.children);
    if (g && (ev.target as Element).closest('.kui-prefs-twisty')) {
      if (expanded.has(path)) expanded.delete(path);
      else expanded.add(path);
      return renderTree();
    }
    show(path);
  });
  tree.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    ev.preventDefault();
    const v = visible();
    const d = ev.key === 'ArrowDown' ? 1 : -1;
    // 展開中的群組本身不是頁面（選它＝第一個子頁），跳過
    let j = v.findIndex((x) => x.path === page) + d;
    while (v[j]?.group && expanded.has(v[j].group!)) j += d;
    if (v[j]) show(v[j].path);
  });

  show(page);
  if (page === 'Hotkeys') panel.focusFilter();
  else tree.focus();
  return { close: () => finish(false) };
}

export interface HotkeyListOptions extends Omit<HotkeysPanelOptions, 'readOnly'> {
  store: Shortcuts;
  onClose?(): void;
}

/** 快捷鍵清單（Help → List Hotkeys，Ctrl+F1）：KiCad 的 DIALOG_LIST_HOTKEYS（唯讀清單）。 */
export function openHotkeyList(opts: HotkeyListOptions): { close(): void } {
  const editor = new HotkeyEditor(opts.store);
  let m: Modal | null = null;
  const finish = (ok: boolean) => {
    if (ok) editor.apply();
    panel.close();
    m?.close();
    opts.onClose?.();
  };
  m = modal('Hotkey List', 'kui-hklist', () => finish(false));
  const dlg = m.dlg;
  const panel = new HotkeysPanel(editor, { ...opts, readOnly: true }, () => dlg);
  const bar = el('div', 'kui-dialog-buttons');
  bar.append(...panel.buttons, el('span', 'kui-spacer'), button('Cancel', () => finish(false)), button('OK', () => finish(true)));
  m.body.append(panel.el, bar);
  panel.focusFilter();
  return { close: () => finish(false) };
}

/**
 * 從編輯器的選單取動作的 KiCad friendly name（選單文字，例如 'Open...'）；只收與清單名稱（去掉 ...）相同的，
 * 避免選單上另取的名稱。
 */
export function menuFriendlyNames(menus: readonly MenuEntry[], map: Readonly<Record<string, string>>): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (items: readonly MenuEntry[], path: string) => {
    for (const e of items) {
      if (e.type === 'menu') walk(e.items, childPath(path, e.label));
      else if (e.type === 'item') {
        const id = map[childPath(path, e.label)];
        if (id && !out.has(id) && normLabel(e.label) === actionInfo(id)?.label) out.set(id, e.label);
      }
    }
  };
  walk(menus, '');
  return out;
}

export interface HotkeyDialogsOptions {
  editor: PreferencesOptions['editor'];
  /** 與 ActionManager 相同的使用者設定（快捷鍵寫在 kicad.hotkeys，兩個編輯器共用）。 */
  settings: Settings;
  /** 編輯器的選單與「選單路徑 → 動作」對照（衝突訊息中的 friendly name）。 */
  menus: readonly MenuEntry[];
  menuActions: Readonly<Record<string, string>>;
  notify?(text: string): void;
  /** 該編輯器自己的偏好設定頁（Grids、Toolbars…）：連到編輯器的即時狀態，取代 `sharedEditorPages` 的同名頁。 */
  pages?: Readonly<Record<string, PrefsPageSpec>>;
  /** 對話框關閉後（App 把焦點還給畫布）。 */
  onClose?(): void;
}

/** implementHotkeyDialogs 接上的動作。 */
export const HOTKEY_DIALOG_ACTIONS = ['common.SuiteControl.openPreferences', 'common.SuiteControl.listHotKeys'] as const;

/** 實作 Preferences → Preferences…（Ctrl+,）與 Help → List Hotkeys（Ctrl+F1）。 */
export function implementHotkeyDialogs(actions: ActionManager, o: HotkeyDialogsOptions): void {
  watchCommonPrefs(o.settings);
  let store: Shortcuts | null = null;
  let names: Map<string, string> | null = null;
  const common = () => {
    store ??= createHotkeyStore({ settings: o.settings, overridesKey: actions.shortcuts.overridesKey });
    names ??= menuFriendlyNames(o.menus, o.menuActions);
    const n = names;
    return { actions, store, mac: actions.shortcuts.platform === 'mac', notify: o.notify, onClose: o.onClose, friendlyName: (id: string) => n.get(id) };
  };
  const busy = () => !!document.querySelector('dialog.kui-dialog[open]');
  const [prefs, list] = HOTKEY_DIALOG_ACTIONS;
  actions.implement(prefs, () => void (busy() || openPreferences({ ...common(), editor: o.editor, common: commonPrefsStore(o.settings), mouse: mousePrefsStore(o.settings), pages: { ...sharedEditorPages(o.settings), ...o.pages } })));
  actions.implement(list, () => void (busy() || openHotkeyList(common())));
}
