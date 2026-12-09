// Preferences › Colors 頁。版面照 KiCad 10.0.8 的錄製（kicad10/dialogs/preferences/sch-colors.txt、sym-colors.txt）：
// 原理圖編輯器：Theme 下拉選單（內建主題唯讀、New Theme…）、Override individual item colors、Open Theme Folder，
// 左邊 46 項色票，右邊預覽；符號編輯器：「沿用原理圖編輯器的主題」或指定主題。
import {
  CLASSIC_THEME_NAME,
  KICAD_DEFAULT_THEME,
  SCH_COLOR_ITEMS,
  boardColor,
  pcbThemeName,
  withBoardColor,
  type BoardColorItem,
  cssColor,
  isBuiltinTheme,
  normalizeColorSettings,
  overridesItemColors,
  resolveTheme,
  schColors,
  schPalette,
  themeLabel,
  themeNames,
  validThemeName,
  withOverride,
  withSchColor,
  type ColorThemeSettings,
  type KiCadColorTheme,
  type Rgba,
  type SchColorKey,
} from './color-theme';
import { colorPreview } from './colors-preview';
import { el } from './popup';

export interface ColorsPageOptions {
  /** 新主題的名稱；null＝取消。 */
  ask(title: string, initial: string): Promise<string | null>;
  /** 色彩選擇；null＝取消。 */
  pick(title: string, initial: Rgba): Promise<Rgba | null>;
}

const THEME_ALPHA_NOTE = 'Built-in themes are read-only. Create a new theme to change colors.';

const sortedThemes = (s: ColorThemeSettings): string[] => themeNames(s).sort((a, b) => themeLabel(a).localeCompare(themeLabel(b)));

/** 主題下拉選單：主題、分隔的 `---`、New Theme...（KiCad 10.0.8 sch-colors-choices／pcbprefs2-colors-choices）。 */
/** `board`：PCB 編輯器的下拉沒有 KiCad Classic（rec-pcb49 pcbprefs5-combo：只有 KiCad Default、---、New Theme...）。 */
const themeOptions = (s: ColorThemeSettings, board = false): HTMLOptionElement[] => [
  ...sortedThemes(s)
    .filter((n) => !board || n !== CLASSIC_THEME_NAME)
    .map((n) => Object.assign(el('option', '', themeLabel(n)), { value: n })),
  Object.assign(el('option', '', '---'), { value: '\0sep', disabled: true }),
  Object.assign(el('option', '', 'New Theme...'), { value: '\0new' }),
];

/** 原理圖編輯器的 Colors 頁。 */
export function schematicColorsPage(initial: ColorThemeSettings, o: ColorsPageOptions): { el: HTMLElement; value(): ColorThemeSettings; reset(): void } {
  let st = normalizeColorSettings(initial);
  const root = el('div', 'kui-colors');
  const head = el('div', 'kui-colors-head');
  const combo = el('select', 'kd-choice') as HTMLSelectElement;
  combo.name = 'theme';
  combo.setAttribute('aria-label', 'Theme');
  const override = el('input', '') as HTMLInputElement;
  override.type = 'checkbox';
  override.name = 'override';
  const overrideLabel = el('label', 'kui-colors-override');
  overrideLabel.append(override, el('span', '', 'Override individual item colors'));
  const folder = el('button', 'kui-btn', 'Open Theme Folder') as HTMLButtonElement;
  folder.type = 'button';
  folder.disabled = true;
  folder.title = 'Themes are kept in the user settings; there is no folder to open.';
  const themeLabelEl = el('label', 'kui-colors-theme');
  themeLabelEl.append(el('span', '', 'Theme:'), combo);
  head.append(themeLabelEl, overrideLabel, el('span', 'kui-spacer'), folder);
  const body = el('div', 'kui-colors-body');
  const list = el('div', 'kui-colors-list');
  list.setAttribute('role', 'list');
  const previewBox = el('div', 'kui-colors-previewbox');
  const note = el('div', 'kui-colors-note');
  body.append(list, previewBox);
  root.append(head, body, note);

  const current = (): KiCadColorTheme => resolveTheme(st, st.theme);
  const readOnly = (): boolean => isBuiltinTheme(st.theme);

  const swatches = new Map<SchColorKey, HTMLButtonElement>();
  for (const it of SCH_COLOR_ITEMS) {
    const row = el('div', 'kui-colors-row');
    row.setAttribute('role', 'listitem');
    const sw = el('button', 'kui-swatch') as HTMLButtonElement;
    sw.type = 'button';
    sw.name = it.key;
    sw.setAttribute('aria-label', it.label);
    const chip = el('span', 'kui-swatch-chip');
    sw.append(chip);
    sw.addEventListener('click', () => void change(it.key, it.label));
    swatches.set(it.key, sw);
    row.append(sw, el('span', 'kui-colors-label', it.label));
    list.append(row);
  }

  async function change(key: SchColorKey, label: string): Promise<void> {
    if (readOnly()) return;
    const now = schColors(current())[key];
    const picked = await o.pick(label, now);
    if (!picked) return;
    st.user[st.theme] = withSchColor(current(), key, picked);
    render();
  }

  const render = (): void => {
    combo.replaceChildren(...themeOptions(st));
    combo.value = st.theme;
    const t = current();
    const c = schColors(t);
    for (const [k, sw] of swatches) {
      (sw.firstElementChild as HTMLElement).style.setProperty('--c', cssColor(c[k]));
      sw.disabled = readOnly();
      sw.title = readOnly() ? THEME_ALPHA_NOTE : '';
    }
    override.checked = overridesItemColors(t);
    override.disabled = readOnly();
    previewBox.replaceChildren(colorPreview(schPalette(t)));
  };

  combo.addEventListener('change', () => {
    if (combo.value === '\0new') {
      combo.value = st.theme;
      void newTheme();
    } else {
      st.theme = combo.value;
      note.textContent = '';
      render();
    }
  });
  override.addEventListener('change', () => {
    if (readOnly()) return;
    st.user[st.theme] = withOverride(current(), override.checked);
    render();
  });

  async function newTheme(): Promise<void> {
    const name = await o.ask('New Color Theme', '');
    if (name === null) return;
    const n = name.trim();
    if (!validThemeName(n) || n in st.user) {
      note.textContent = n === '' ? 'Theme name cannot be empty.' : n in st.user || isBuiltinTheme(n) ? `A theme named "${n}" already exists.` : 'Theme name contains characters that are not allowed.';
      return;
    }
    note.textContent = '';
    const copy = JSON.parse(JSON.stringify(current())) as KiCadColorTheme;
    copy.meta = { ...copy.meta, name: n };
    st.user[n] = copy;
    st.theme = n;
    render();
  }

  render();
  return {
    el: root,
    value: () => normalizeColorSettings(st),
    // Reset Colors to Defaults：目前的使用者主題換回 KiCad Default 的色彩（內建主題本來就是預設，不動）
    reset: () => {
      if (!readOnly()) {
        const t = current();
        st.user[st.theme] = { ...t, schematic: { ...KICAD_DEFAULT_THEME.schematic } };
      }
      render();
    },
  };
}

/** 符號編輯器的 Colors 頁：沿用原理圖編輯器的主題，或指定主題。 */
export function symbolColorsPage(initial: ColorThemeSettings): { el: HTMLElement; value(): ColorThemeSettings; reset(): void } {
  const st = normalizeColorSettings(initial);
  const root = el('div', 'kui-colors-sym');
  const mk = (value: string, label: string): { row: HTMLElement; input: HTMLInputElement } => {
    const row = el('label', 'kui-form-row');
    const input = el('input', '') as HTMLInputElement;
    input.type = 'radio';
    input.name = 'symThemeMode';
    input.value = value;
    row.append(input, el('span', '', label));
    return { row, input };
  };
  const inherit = mk('inherit', 'Use schematic editor color theme');
  const own = mk('own', 'Use theme:');
  const combo = el('select', 'kd-choice') as HTMLSelectElement;
  combo.name = 'symTheme';
  combo.setAttribute('aria-label', 'Theme');
  combo.replaceChildren(...sortedThemes(st).map((n) => Object.assign(el('option', '', themeLabel(n)), { value: n })));
  own.row.append(combo);
  root.append(inherit.row, own.row);
  const sync = (): void => {
    combo.disabled = !own.input.checked;
  };
  const setFrom = (name: string): void => {
    inherit.input.checked = name === '';
    own.input.checked = name !== '';
    combo.value = name === '' ? st.theme : name;
    sync();
  };
  setFrom(st.symTheme);
  inherit.input.addEventListener('change', sync);
  own.input.addEventListener('change', sync);
  return {
    el: root,
    value: () => normalizeColorSettings({ ...st, symTheme: own.input.checked ? combo.value : '' }),
    reset: () => setFrom(''),
  };
}


export interface BoardColorsPageOptions extends ColorsPageOptions {
  /** 色票項目（boardColorItems：板上的自訂層名稱）。 */
  items: readonly BoardColorItem[];
  /** 右邊的預覽（PCB 編輯器自己的示範板）；沒有時只有背景色。 */
  preview?: (theme: KiCadColorTheme) => HTMLElement;
  /** 哪個編輯器的主題：PCB（`pcbTheme`，下拉沒有 Classic）或封裝編輯器（`fpTheme`，有 Classic）。預設 PCB。 */
  editor?: 'pcb' | 'fp';
}

/**
 * PCB 編輯器的 Colors 頁（rec-pcb2 pcbprefs-colors、rec-pcb46 pcbprefs2-colors）：Theme 下拉、Open Theme Folder，
 * 左邊 240 px 寬的色票清單（115 項），右邊預覽。沒有 Override individual item colors（KiCad 的這一頁把它藏起來）。
 */
export function boardColorsPage(initial: ColorThemeSettings, o: BoardColorsPageOptions): { el: HTMLElement; value(): ColorThemeSettings; reset(): void } {
  const st = normalizeColorSettings(initial);
  const fp = o.editor === 'fp';
  let name = fp ? st.fpTheme : pcbThemeName(st);
  /** 沒換主題時 pcbTheme 保持原值（空字串＝沿用原理圖的主題）。 */
  const opened = name;
  const root = el('div', 'kui-colors board');
  const head = el('div', 'kui-colors-head');
  const combo = el('select', 'kd-choice') as HTMLSelectElement;
  combo.name = 'theme';
  combo.setAttribute('aria-label', 'Theme');
  const folder = el('button', 'kui-btn', 'Open Theme Folder') as HTMLButtonElement;
  folder.type = 'button';
  folder.disabled = true;
  folder.title = 'Themes are kept in the user settings; there is no folder to open.';
  const themeLabelEl = el('label', 'kui-colors-theme');
  themeLabelEl.append(el('span', '', 'Theme:'), combo);
  head.append(themeLabelEl, el('span', 'kui-spacer'), folder);
  const body = el('div', 'kui-colors-body');
  const list = el('div', 'kui-colors-list');
  list.setAttribute('role', 'list');
  const previewBox = el('div', 'kui-colors-previewbox');
  const note = el('div', 'kui-colors-note');
  body.append(list, previewBox);
  root.append(head, body, note);

  const current = (): KiCadColorTheme => resolveTheme(st, name);
  const readOnly = (): boolean => isBuiltinTheme(name);
  const swatches = new Map<string, HTMLButtonElement>();
  for (const it of o.items) {
    const row = el('div', 'kui-colors-row');
    row.setAttribute('role', 'listitem');
    const sw = el('button', 'kui-swatch') as HTMLButtonElement;
    sw.type = 'button';
    sw.name = it.key;
    sw.setAttribute('aria-label', it.label);
    sw.append(el('span', 'kui-swatch-chip'));
    sw.addEventListener('click', () => void change(it));
    swatches.set(it.key, sw);
    row.append(sw, el('span', 'kui-colors-label', it.label));
    list.append(row);
  }

  async function change(it: BoardColorItem): Promise<void> {
    if (readOnly()) return;
    const now = boardColor(current(), it.key) ?? { r: 255, g: 255, b: 255, a: 1 };
    const picked = await o.pick(it.label, now);
    if (!picked) return;
    st.user[name] = withBoardColor(current(), it.key, picked);
    render();
  }

  const render = (): void => {
    combo.replaceChildren(...themeOptions(st, !fp));
    combo.value = name;
    const t = current();
    for (const [k, sw] of swatches) {
      const c = boardColor(t, k);
      const chip = sw.firstElementChild as HTMLElement;
      chip.style.setProperty('--c', c ? cssColor(c) : 'transparent');
      chip.classList.toggle('none', !c);
      sw.disabled = readOnly();
      sw.title = readOnly() ? THEME_ALPHA_NOTE : '';
    }
    // 封裝編輯器的 Colors 頁右邊是空的（rec-pcb51 pcb51-colors-combo），不鋪背景色
    const bg = fp ? null : boardColor(t, 'background');
    previewBox.style.background = bg ? cssColor(bg) : '';
    previewBox.replaceChildren(...(o.preview ? [o.preview(t)] : []));
  };

  combo.addEventListener('change', () => {
    if (combo.value === '\0new') {
      combo.value = name;
      void newTheme();
    } else if (combo.value !== '\0sep') {
      name = combo.value;
      note.textContent = '';
      render();
    }
  });

  async function newTheme(): Promise<void> {
    const n = (await o.ask('New Color Theme', ''))?.trim();
    if (n === undefined) return;
    if (!validThemeName(n) || n in st.user) {
      note.textContent = n === '' ? 'Theme name cannot be empty.' : n in st.user || isBuiltinTheme(n) ? `A theme named "${n}" already exists.` : 'Theme name contains characters that are not allowed.';
      return;
    }
    note.textContent = '';
    const copy = JSON.parse(JSON.stringify(current())) as KiCadColorTheme;
    copy.meta = { ...copy.meta, name: n };
    st.user[n] = copy;
    name = n;
    render();
  }

  render();
  return {
    el: root,
    value: () => normalizeColorSettings(fp ? { ...st, fpTheme: name } : { ...st, pcbTheme: name === opened ? st.pcbTheme : name }),
    // Reset Colors to Defaults：目前的使用者主題的板子色彩換回 KiCad Default 的（內建主題不動）
    reset: () => {
      if (!readOnly()) st.user[name] = { ...current(), board: JSON.parse(JSON.stringify(KICAD_DEFAULT_THEME.board ?? {})) as Record<string, unknown> };
      render();
    },
  };
}
