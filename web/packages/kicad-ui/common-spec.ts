// Preferences → Common 頁（欄位、標題與預設值照 KiCad 10.0.8 的錄製：kicad10/dialogs/preferences/common.txt，選項的效果見 common-effects.md）。
// 與 KiCad 不同的地方：Auto Save 區段是 WebOS 自己的（KiCad 10 的 Common 頁沒有）；沒有對應功能的選項停用並寫明原因，值仍照存。
import type { Settings } from '@webos/settings';
import { formStore, type FormSpec, type FormStore, type FormValues } from './form-page';

const BROWSER = 'WebOS draws with the browser canvas.';
const NO_PCB = 'Needs the PCB editor (Phase 15).';

export const COMMON_SPEC: FormSpec = {
  columns: [
    [
      {
        title: 'Rendering Engine',
        fields: [
          { kind: 'radio', key: 'renderer', label: '', default: 'accelerated', options: [{ value: 'accelerated', label: 'Accelerated Graphics' }, { value: 'fallback', label: 'Fallback Graphics' }], disabled: BROWSER },
          { kind: 'select', key: 'antialiasing', label: 'Antialiasing:', default: 'high', options: [{ value: 'none', label: 'No Antialiasing' }, { value: 'fast', label: 'Fast Antialiasing' }, { value: 'high', label: 'High Quality Antialiasing' }], disabled: BROWSER },
        ],
      },
      {
        title: 'Helper Applications',
        fields: [
          { kind: 'text', key: 'textEditor', label: 'Text editor:', default: '', width: 300, disabled: 'WebOS has no external text editor.' },
          { kind: 'radio', key: 'pdfViewer', label: '', default: 'system', options: [{ value: 'system', label: 'System default PDF viewer' }, { value: 'other', label: 'Other:' }], disabled: 'WebOS opens PDF files in its own viewer.' },
          { kind: 'text', key: 'pdfViewerPath', label: '', default: '', width: 300, disabled: 'WebOS opens PDF files in its own viewer.' },
        ],
      },
      {
        title: 'User Interface',
        fields: [
          { kind: 'check', key: 'scrollbars', label: 'Show scrollbars in editors', default: false, disabled: 'Editor scrollbars are not drawn yet.' },
          { kind: 'check', key: 'focusFollowsMouse', label: 'Focus follows mouse between schematic and PCB editors', default: false, disabled: NO_PCB },
          { kind: 'check', key: 'hotkeyPopup', label: 'Show popup indicator when toggling settings with hotkeys', default: true, disabled: 'The popup could not be recorded from KiCad 10.0.8; the toggled state shows in the status bar.' },
          { kind: 'check', key: 'altRows', label: 'Use alternating row colors in tables', default: false },
          { kind: 'check', key: 'noCustomCursors', label: 'Disable custom cursors', default: false, disabled: 'WebOS editors use the standard cursors only.' },
          { kind: 'radio', key: 'iconTheme', label: 'Icon theme:', inline: true, default: 'auto', options: [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'auto', label: 'Automatic' }] },
          { kind: 'radio', key: 'iconSize', label: 'Toolbar icon size:', inline: true, default: 'normal', options: [{ value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }, { value: 'large', label: 'Large' }] },
          { kind: 'number', key: 'contrastDim', label: 'High-contrast mode dimming factor:', unit: '%', default: 80, min: 0, max: 100, int: true, disabled: 'High-contrast mode needs PCB layers (Phase 15).' },
        ],
      },
    ],
    [
      {
        title: 'Scaling',
        fields: [{ kind: 'number', key: 'ppi', label: 'Display PPI:', default: 91, min: 1, max: 1000, int: true, disabled: 'The browser provides the display scale.' }],
      },
      {
        title: 'Editing',
        fields: [
          { kind: 'check', key: 'warpMouse', label: 'Warp mouse to anchor of moved object', default: true, disabled: 'A web page cannot move the pointer.' },
          { kind: 'check', key: 'firstHotkeySelectsTool', label: 'First hotkey selects tool', default: false, disabled: 'Hotkeys only select the tool; starting the item at the cursor is not implemented.' },
        ],
      },
      {
        title: 'Session',
        fields: [
          { kind: 'check', key: 'rememberOpen', label: 'Remember open files for next project launch', default: false, disabled: 'WebOS restores open windows from its own session.' },
          { kind: 'number', key: 'fileHistory', label: 'File history size:', default: 9, min: 0, max: 99, int: true },
        ],
      },
      {
        title: 'Project Backup',
        fields: [
          { kind: 'check', key: 'backup', label: 'Automatically backup projects', default: true },
          { kind: 'select', key: 'backupFormat', label: 'Format:', default: 'incremental', options: [{ value: 'incremental', label: 'Incremental' }, { value: 'zip', label: 'Zip archive' }], disabled: 'Backups are always written as zip archives.' },
          { kind: 'select', key: 'backupLocation', label: 'Location:', default: 'project', options: [{ value: 'project', label: 'Project directory' }, { value: 'user', label: 'User data directory' }], disabled: 'Backups are always written to the project directory.' },
          { kind: 'number', key: 'backupMaxMB', label: 'Maximum total backup size:', unit: 'MB', default: 100, min: 1, max: 10000, int: true },
        ],
      },
      {
        title: 'Auto Save (WebOS)',
        fields: [
          { kind: 'number', key: 'autoSaveSec', label: 'Auto save interval (0 = off):', unit: 'seconds', default: 120, min: 0, max: 3600, int: true },
          { kind: 'number', key: 'backupMinSec', label: 'Minimum time between backups:', unit: 'seconds', default: 300, min: 0, max: 86400, int: true },
          { kind: 'number', key: 'backupMaxCount', label: 'Maximum backups to keep:', default: 25, min: 1, max: 1000, int: true },
        ],
      },
    ],
  ],
};

/** 專案管理器的「最近開啟」清單存在 localStorage 的哪個鍵（Maintenance 頁的 Clear "Open Recent" History 也用）。 */
export const KICAD_RECENT_KEY = 'kicad-project.recent';

/**
 * Preferences › Maintenance（KiCad 10.0.8 錄製：kicad10/dialogs/preferences/maintenance.txt）：按下按鈕後頁面頂端出現訊息列
 * （「File history cleared.」「All dialogs reset to defaults.」「"Don't show again" dialogs reset.」）。
 */
export const MAINTENANCE_SPEC: FormSpec = {
  columns: [
    [
      {
        fields: [
          { kind: 'number', key: 'cacheDays', label: '3D cache file duration:', unit: 'days', default: 30, min: 0, max: 3650, int: true, disabled: 'WebOS has no 3D cache (Phase 14).' },
          { kind: 'button', label: 'Clear "Open Recent" History', action: 'clearRecent' },
          { kind: 'button', label: 'Reset "Don\'t Show Again" Dialogs', action: 'resetDontShow' },
          { kind: 'button', label: 'Reset All Dialogs to Defaults', action: 'resetDialogs' },
          { kind: 'button', label: 'Reset All Program Settings to Defaults', action: 'resetAll', disabled: 'KiCad 10.0.8 showed no response to this button in the recording, so its behaviour is not known.' },
        ],
      },
    ],
  ],
};

/** Maintenance 頁按鈕的處理：WebOS 沒有儲存對話框大小與「不再顯示」的旗標，所以這兩個按鈕只是回報（狀態本來就是預設）。 */
export function maintenanceHandlers(storage: Pick<Storage, 'removeItem'> = localStorage): Record<string, () => string> {
  return {
    clearRecent: () => {
      try {
        storage.removeItem(KICAD_RECENT_KEY);
      } catch {
        // 無法存取儲存空間：清單本來就無法保存
      }
      return 'File history cleared.';
    },
    resetDontShow: () => '"Don\'t show again" dialogs reset.',
    resetDialogs: () => 'All dialogs reset to defaults.',
  };
}

/** Common 頁的設定（原理圖、符號編輯器與專案管理器共用，`kicad.save`）。 */
export function commonPrefsStore(settings: Settings): FormStore {
  return formStore(settings, 'kicad.save', COMMON_SPEC);
}

/** 設定的效果寫在 <html> 的屬性上，由 style.css 依屬性切換（工具列圖示大小、圖示主題、表格交替列色）。 */
export function applyCommonPrefs(v: FormValues, root: HTMLElement = document.documentElement): void {
  root.dataset.kuiIconSize = String(v.iconSize);
  if (v.iconTheme === 'auto') delete root.dataset.kuiIcons;
  else root.dataset.kuiIcons = String(v.iconTheme);
  root.dataset.kuiAltRows = v.altRows === true ? 'on' : 'off';
}

/** 套用目前的設定，之後設定改變（本頁或其他視窗）時再套用。 */
export function watchCommonPrefs(settings: Settings, root: HTMLElement = document.documentElement): void {
  const store = commonPrefsStore(settings);
  applyCommonPrefs(store.get(), root);
  settings.on((c) => {
    if (c.key === 'kicad.save') applyCommonPrefs(store.get(), root);
  });
}
