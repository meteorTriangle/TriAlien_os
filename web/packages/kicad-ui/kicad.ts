// KiCad 專案管理器選單（kicad10/project-manager.md）的項目 → KiCad 10 動作名稱（kicad10/default.hotkeys）。
import projectManagerMenuMd from './kicad10/project-manager.md?raw';
import { registerMenuLabels } from './labels';
import { parseMenuMarkdown } from './menu-data';
import type { ToolbarItem } from './toolbar-data';

export const KICAD_MENUS = parseMenuMarkdown(projectManagerMenuMd);

/** 專案管理器的上方工具列（對照 KiCad 10 主視窗工具列）。 */
export const KICAD_TOOLBAR: ToolbarItem[] = [
  { type: 'TOOL', name: 'common.Control.new' },
  { type: 'TOOL', name: 'common.Control.open' },
  { type: 'TOOL', name: 'common.Control.saveAs' },
  { type: 'SEPARATOR' },
  { type: 'TOOL', name: 'common.Control.zoomRedraw' },
  { type: 'TOOL', name: 'common.Control.openDirectory' },
  { type: 'SEPARATOR' },
  { type: 'TOOL', name: 'common.SuiteControl.openPreferences' },
];

export const KICAD_MENU_ACTIONS: Readonly<Record<string, string>> = {
  'File/New Project': 'common.Control.new',
  'File/Open Project': 'common.Control.open',
  'File/Save As': 'common.Control.saveAs',
  'File/Quit': 'common.Control.quit',

  'Edit/Cut': 'common.Interactive.cut',
  'Edit/Copy': 'common.Interactive.copy',
  'Edit/Paste': 'common.Interactive.paste',

  'View/Refresh': 'common.Control.zoomRedraw',
  'View/Open Text Editor': 'common.Control.openWithTextEditor',
  'View/Browse Project Files': 'common.Control.openDirectory',

  'Tools/Symbol Editor': 'common.Control.showSymbolEditor',
  'Tools/Footprint Editor': 'common.Control.showFootprintEditor',
  'Tools/Calculator Tools': 'common.Control.showCalculatorTools',

  'Preferences/Configure Paths': 'common.SuiteControl.configurePaths',
  'Preferences/Manage Symbol Libraries': 'common.SuiteControl.showSymbolLibTable',
  'Preferences/Manage Footprint Libraries': 'common.SuiteControl.showFootprintLibTable',
  'Preferences/Manage Design Block Libraries': 'common.SuiteControl.showDesignBLockLibTable',
  'Preferences/Preferences': 'common.SuiteControl.openPreferences',

  'Help/Help': 'common.SuiteControl.help',
  'Help/Getting Started with KiCad': 'common.SuiteControl.gettingStarted',
  'Help/Get Involved': 'common.SuiteControl.getInvolved',
  'Help/Donate': 'common.SuiteControl.donate',
  'Help/Report Bug': 'common.SuiteControl.reportBug',
  'Help/List Hotkeys': 'common.SuiteControl.listHotKeys',
  'Help/About KiCad': 'common.SuiteControl.about',
};

registerMenuLabels(KICAD_MENU_ACTIONS);

/** 專案管理器使用的快捷鍵範圍。 */
export const KICAD_SCOPES = ['common'];

const KICAD_KNOWN = new Set([
  ...Object.values(KICAD_MENU_ACTIONS),
  'common.Interactive.cancel',
]);

export const kicadIncludes = (id: string): boolean => KICAD_KNOWN.has(id);
