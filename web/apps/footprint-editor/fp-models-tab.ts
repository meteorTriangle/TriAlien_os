// Footprint Properties › 3D Models（14-F，D14-12）：KiCad 10.0.8 的 PANEL_FP_PROPERTIES_3D_MODEL 版面（`rec-fpdlg.sh` fpprops 的
// 第 5 頁錄製）：上方模型表（問題圖示、3D Model(s)、Show）與 ＋／資料夾／刪除、Configure Paths…；下方左側 Scale、Rotation、
// Offset 三組 X／Y／Z（文字＋ − ＋）與 Opacity 滑桿，右側 Preview（3D）與檢視按鈕。
// 數值格式（KiCad 的 formatScaleValue／formatRotationValue／formatOffsetValue）：%.4f、%.2f°、%.6f mm；− ＋ 的步距
// 由 rec-fp3d.sh 的 m-spin 核對。表格與數值的修改都可以在對話框內復原；按 OK 才寫回封裝。
import { type KiDialog, TableGrid, formGrid, hbox, kdLabel, staticBox, vbox } from '@webos/kicad-ui';
import { readModels, type ModelRef, type Xyz } from '@webos/fp-editor';
import type { FootprintShape, SList } from '@webos/eda-core';

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export type PreviewView = 'iso' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';

export interface ModelPreview {
  setFootprint(shape: FootprintShape): void;
  setModels(refs: readonly ModelRef[]): void;
  setView(v: PreviewView): void;
  setBoardVisible(on: boolean): void;
  reload(): void;
  dispose(): void;
}

export interface ModelsTabDeps {
  shape: FootprintShape;
  /** 建立 3D 預覽（WebGL）；沒有時只有表格與數值。 */
  preview?(host: HTMLElement, onStatus: (text: string, error: boolean) => void): ModelPreview;
  /** 資料夾按鈕：選一個模型檔，回傳寫進 (model …) 的路徑；取消時 null。 */
  browse?(): Promise<string | null>;
  /** Configure Paths…（路徑變數）；改了之後預覽重新載入。 */
  configurePaths?(): Promise<boolean>;
}

/** 每列帶著的變換資料（表格的隱藏欄）。 */
interface Xform {
  opacity: number;
  offset: Xyz;
  scale: Xyz;
  rotate: Xyz;
}

const DEFAULT_XFORM: Xform = { opacity: 1, offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] };

const SCALE_STEP = 0.1;
const ROT_STEP = 90;
const OFFSET_STEP = 0.5;
const MAX_SCALE = 10000;
const MAX_ROTATION = 180;
const MAX_OFFSET = 1000;

export const fmtScale = (v: number): string => v.toFixed(4);
export const fmtRotation = (v: number): string => `${(Object.is(v, -0) ? 0 : v).toFixed(2)}°`;
export const fmtOffset = (v: number): string => `${v.toFixed(6)} mm`;

/** 數字加上可選的單位（mm、in、mil、°）。 */
export function parseValue(text: string, kind: 'scale' | 'rotation' | 'offset'): number | null {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(mm|in|"|mils?|th|°|deg)?\s*$/i.exec(text.replace(',', '.'));
  if (!m) return null;
  let v = Number(m[1]);
  const u = (m[2] ?? '').toLowerCase();
  if (kind === 'offset' && (u === 'in' || u === '"')) v *= 25.4;
  if (kind === 'offset' && (u === 'mil' || u === 'mils' || u === 'th')) v *= 0.0254;
  return Number.isFinite(v) ? v : null;
}

/** 角度收在 ±180°（KiCad 的 rotationFromString 依 MAX_ROTATION 收斂；超出時的細節未錄製）。 */
export function wrapRotation(v: number): number {
  if (v > MAX_ROTATION || v < -MAX_ROTATION) {
    v = ((((v + 180) % 360) + 360) % 360) - 180;
    if (v === -180) v = 180;
  }
  return v;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/**
 * 對話框的 Rotation 是檔案 `(rotate (xyz …))` 的相反數（rec-fp3d.sh m-spin：Rotation X 按 ＋ 顯示 90.00°，檔案寫
 * `(rotate (xyz -90 -0 -0))`；m-rotz 改 Z 為 90 後重開對話框顯示 90.00°、檔案是 -90）。顯示時取負號（0 顯示成 0.00°，
 * 不是 -0.00°）；改了這個模型的任何一欄時三軸都由欄位值取負號寫回，所以 0 軸變成 -0，與 KiCad 相同。
 */
export function rotationToUi(file: Xyz): Xyz {
  return file.map((v) => (v === 0 ? 0 : -v)) as Xyz;
}

export function rotationFromUi(ui: Xyz): Xyz {
  return ui.map((v) => -v) as Xyz;
}

/** 隱藏欄的 JSON：JSON.stringify 會把 -0 寫成 0，這裡保留成 "-0"（寫回檔案時要分得出來）。 */
function encXform(x: Xform): string {
  return JSON.stringify(x, (_k, v: unknown) => (Object.is(v, -0) ? '-0' : v));
}

function rowOf(m: ModelRef): string[] {
  return ['', m.path, m.show ? 'true' : '', encXform({ opacity: m.opacity, offset: m.offset, scale: m.scale, rotate: m.rotate })];
}

function xformOf(row: readonly string[] | undefined): Xform {
  try {
    const x = { ...DEFAULT_XFORM, ...(JSON.parse(row?.[3] ?? '') as Partial<Xform>) };
    const xyz = (a: readonly unknown[]): Xyz => a.map(Number) as Xyz;
    return { opacity: Number(x.opacity), offset: xyz(x.offset), scale: xyz(x.scale), rotate: xyz(x.rotate) };
  } catch {
    return { ...DEFAULT_XFORM };
  }
}

function refOf(row: readonly string[]): ModelRef {
  return { path: row[1] ?? '', show: row[2] === 'true', ...xformOf(row) };
}

const VIEW_BUTTONS: readonly [PreviewView | 'board' | 'reload', string, string][] = [
  ['iso', 'Isometric view', 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5'],
  ['board', 'Show board body', 'M4 6h16v12H4zM4 6l16 12'],
  ['left', 'View from left', 'M14 6l-6 6 6 6'],
  ['right', 'View from right', 'M10 6l6 6-6 6'],
  ['front', 'View from front', 'M6 10l6 6 6-6'],
  ['back', 'View from back', 'M6 14l6-6 6 6'],
  ['top', 'View from top', 'M5 5h14v14H5zM12 9v6M9 12h6'],
  ['bottom', 'View from bottom', 'M5 5h14v14H5zM9 12h6'],
  ['reload', 'Reload board and 3D models', 'M19 12a7 7 0 1 1-2-4.9M19 4v4h-4'],
];

function iconBtn(title: string, path: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'kd-ibtn fp-m3d-vbtn');
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="${path}"/></svg>`;
  b.addEventListener('click', onClick);
  return b;
}

export interface ModelsTab {
  el: HTMLElement;
  /** 目前表格裡的模型（OK 時寫回）。 */
  models(): ModelRef[];
  /** 分頁第一次顯示時建立預覽（WebGL 只在需要時開）。 */
  activate(): void;
  dispose(): void;
}

export function modelsTab(d: KiDialog, root: SList, deps: ModelsTabDeps): ModelsTab {
  let preview: ModelPreview | null = null;
  let boardOn = true;
  const status = el('div', 'fp-m3d-status');
  status.hidden = true;
  const sync = () => preview?.setModels(grid.rows.map(refOf));

  const configure = el('button', 'kd-btn', 'Configure Paths…');
  configure.type = 'button';
  configure.disabled = !deps.configurePaths;
  configure.addEventListener('click', () => {
    void deps.configurePaths?.().then((changed) => {
      if (changed) preview?.reload();
    });
  });
  const grid: TableGrid = new TableGrid(
    d,
    [
      { title: '', width: '22px', kind: 'fixed' },
      { title: '3D Model(s)', width: '1fr' },
      { title: 'Show', width: '60px', kind: 'check' },
      { title: '', width: '0', kind: 'hidden' },
    ],
    readModels(root).map(rowOf),
    {
      buttons: deps.browse ? ['add', 'browse', 'delete'] : ['add', 'delete'],
      cls: 'fp-m3d-grid',
      newRow: () => ['', '', 'true', encXform(DEFAULT_XFORM)],
      onBrowse: () => {
        void deps.browse?.().then((p) => {
          if (p) grid.addRow(['', p, 'true', encXform(DEFAULT_XFORM)]);
        });
      },
      onSelect: () => fill(),
      onChange: () => {
        fill();
        sync();
      },
      barExtra: configure,
    },
  );

  // ── Scale／Rotation／Offset：文字＋ − ＋ ──
  type Kind = 'scale' | 'rotation' | 'offset';
  const fmt = (k: Kind, v: number): string => (k === 'scale' ? fmtScale(v) : k === 'rotation' ? fmtRotation(v) : fmtOffset(v));
  const key = (k: Kind): 'scale' | 'rotate' | 'offset' => (k === 'rotation' ? 'rotate' : k);
  const norm = (k: Kind, v: number): number => (k === 'scale' ? clamp(v, 1 / MAX_SCALE, MAX_SCALE) : k === 'rotation' ? wrapRotation(v) : clamp(v, -MAX_OFFSET, MAX_OFFSET));
  const inputs: Record<Kind, HTMLInputElement[]> = { scale: [], rotation: [], offset: [] };
  const commit = (k: Kind, axis: number, v: number) => {
    const i = grid.selected;
    if (i < 0) return fill();
    const row = grid.rows[i]!;
    const x = xformOf(row);
    // 改任何一欄，KiCad 都把三軸旋轉由欄位值取負號寫回（rec-fp3d.sh m-scale、m-off：只改 Scale X 或 Offset，
    // 檔案的 rotate 也從 0 0 0 變成 -0 -0 -0）；沒動過的模型不受影響
    const ui = rotationToUi(x.rotate);
    if (k === 'rotation') ui[axis] = norm(k, v);
    else {
      const arr = [...x[key(k)]] as Xyz;
      arr[axis] = norm(k, v);
      x[key(k)] = arr;
    }
    x.rotate = rotationFromUi(ui);
    grid.setCell(i, 3, encXform(x));
    fill(true);
  };
  const group = (title: string, k: Kind, step: number) => {
    const cells: HTMLElement[] = [];
    ['X:', 'Y:', 'Z:'].forEach((lab, axis) => {
      const t = el('input', 'kd-text fp-m3d-num');
      t.type = 'text';
      t.spellcheck = false;
      t.setAttribute('aria-label', `${title} ${lab}`);
      t.addEventListener('change', () => {
        const v = parseValue(t.value, k);
        if (v === null) return fill();
        commit(k, axis, v);
      });
      // Enter 只套用這一格、不按 OK（wxTE_PROCESS_ENTER 的行為；KiCad 這幾格是否如此未錄製）
      t.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          t.dispatchEvent(new Event('change'));
        }
      });
      inputs[k].push(t);
      const spin = (sign: number, text: string, tip: string) => {
        const b = el('button', 'kd-spin-btn', text);
        b.type = 'button';
        b.title = tip;
        b.tabIndex = -1;
        b.addEventListener('click', (e) => {
          const cur = parseValue(t.value, k);
          if (cur === null || grid.selected < 0) return;
          const s = k === 'rotation' && e.shiftKey ? 1 : e.shiftKey ? step / 5 : step;
          const nv = cur + sign * s;
          commit(k, axis, k === 'rotation' ? clamp(nv, -MAX_ROTATION, MAX_ROTATION) : nv);
        });
        return b;
      };
      const box = el('span', 'kd-spin fp-m3d-spin');
      box.append(t, spin(-1, '−', 'Decrement'), spin(1, '+', 'Increment'));
      cells.push(kdLabel(lab), box);
    });
    return staticBox(title, formGrid('auto 1fr', ...cells));
  };
  const opacity = el('input', 'fp-m3d-opacity');
  opacity.type = 'range';
  opacity.min = '0';
  opacity.max = '100';
  opacity.value = '100';
  opacity.setAttribute('aria-label', 'Opacity');
  opacity.addEventListener('input', () => {
    // 拖曳中即時更新預覽；放開（change）才記一個復原步驟
    const i = grid.selected;
    if (i < 0 || !preview) return;
    const refs = grid.rows.map(refOf);
    refs[i]!.opacity = Number(opacity.value) / 100;
    preview.setModels(refs);
  });
  opacity.addEventListener('change', () => {
    const i = grid.selected;
    if (i < 0) return fill();
    const x = xformOf(grid.rows[i]);
    x.opacity = Number(opacity.value) / 100;
    grid.setCell(i, 3, encXform(x));
  });

  /** 選取列的數值填進欄位；`force` 時連正在編輯的欄位也重排格式（Enter 之後）。 */
  function fill(force = false): void {
    const i = grid.selected;
    const row = i >= 0 ? grid.rows[i] : undefined;
    const x = row ? xformOf(row) : null;
    for (const k of ['scale', 'rotation', 'offset'] as const) {
      inputs[k].forEach((t, axis) => {
        if (!force && document.activeElement === t && x) return;
        const vals = x ? (k === 'rotation' ? rotationToUi(x.rotate) : x[key(k)]) : null;
        t.value = vals ? fmt(k, vals[axis]!) : '';
      });
    }
    opacity.value = String(Math.round((x?.opacity ?? 1) * 100));
  }

  const controls = vbox(group('Scale', 'scale', SCALE_STEP), group('Rotation', 'rotation', ROT_STEP), group('Offset', 'offset', OFFSET_STEP), staticBox('Opacity', opacity));
  controls.classList.add('fp-m3d-controls');

  const host = el('div', 'fp-m3d-canvas');
  const bar = el('div', 'fp-m3d-vbar');
  for (const [v, tip, path] of VIEW_BUTTONS) {
    if (v === 'board' || v === 'reload') bar.append(el('span', 'fp-m3d-vgap'));
    bar.append(
      iconBtn(tip, path, () => {
        if (!preview) return;
        if (v === 'board') preview.setBoardVisible((boardOn = !boardOn));
        else if (v === 'reload') {
          preview.setFootprint(deps.shape);
          preview.reload();
          sync();
        } else preview.setView(v);
      }),
    );
  }
  host.append(status);
  const previewBox = vbox(kdLabel('Preview'), hbox(host, bar));
  previewBox.classList.add('fp-m3d-preview');

  const top = vbox(grid.el);
  top.classList.add('fp-m3d-top');
  const bottom = hbox(controls, previewBox);
  bottom.classList.add('fp-m3d-bottom');
  const root3d = vbox(top, bottom);
  root3d.classList.add('fp-m3d');
  fill();

  return {
    el: root3d,
    models: () => grid.rows.map(refOf),
    activate() {
      if (preview || !deps.preview) return;
      try {
        preview = deps.preview(host, (text, error) => {
          // 每個模型一行（載入結果或錯誤），疊在預覽左下
          const line = el('div', error ? 'error' : '', text);
          status.append(line);
          while (status.childElementCount > 6) status.firstElementChild?.remove();
          status.hidden = false;
        });
        preview.setFootprint(deps.shape);
        sync();
      } catch (e) {
        status.replaceChildren(el('div', 'error', `無法建立 3D 預覽：${e instanceof Error ? e.message : String(e)}`));
        status.hidden = false;
      }
    },
    dispose() {
      preview?.dispose();
      preview = null;
      status.replaceChildren();
    },
  };
}
