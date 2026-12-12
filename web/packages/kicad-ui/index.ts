// @webos/kicad-ui：KiCad 10 式介面框架（Phase 12A）。規格見 docs/KICAD10_PARITY.md。
import hotkeys from './kicad10/default.hotkeys?raw';

/** KiCad 10.0.8 全部動作的預設快捷鍵（user.hotkeys 格式）。 */
export const KICAD10_HOTKEYS: string = hotkeys;

export { ACTION_EVENT, ActionManager, FIXED_KEYS, parseHotkeys, type ActionEventDetail } from './actions';
export type { ActionImpl, ActionManagerOptions } from './actions';
export { EESCHEMA_MENUS, EESCHEMA_MENU_ACTIONS, EESCHEMA_SCOPES, EESCHEMA_TOOLBARS, SCH_DBLOCK_ACTIONS, SCH_DBLOCK_MENUS, eeschemaIncludes } from './eeschema';
export { FPEDIT_MENUS, FPEDIT_MENU_ACTIONS, FPEDIT_SCOPES, FPEDIT_TOOLBARS, FPEDIT_TREE_ACTIONS, FPEDIT_TREE_MENUS, fpeditIncludes } from './fpedit';
export { PCBNEW_MENUS, PCBNEW_MENU_ACTIONS, PCBNEW_SCOPES, PCBNEW_TOOLBARS, PCB_DBLOCK_ACTIONS, PCB_DBLOCK_MENUS, pcbnewIncludes } from './pcbnew';
export {
  BUILTIN_COLOR_THEMES,
  BUILTIN_THEME_NAMES,
  CLASSIC_THEME_NAME,
  DEFAULT_THEME_NAME,
  KICAD_CLASSIC_THEME,
  KICAD_DEFAULT_THEME,
  SCH_COLOR_ITEMS,
  colorThemeStore,
  cssColor,
  formatColor,
  isBuiltinTheme,
  normalizeColorSettings,
  overridesItemColors,
  parseColor,
  parseColorTheme,
  resolveTheme,
  rgbHex,
  schColors,
  schPalette,
  schematicTheme,
  serializeColorTheme,
  symbolTheme,
  themeLabel,
  themeNames,
  validThemeName,
  withOverride,
  withSchColor,
  BOARD_LAYER_LABELS,
  boardColor,
  boardColorItems,
  fpColorItems,
  fpTheme,
  pcbTheme,
  pcbThemeName,
  withBoardColor,
  type BoardColorItem,
  type ColorThemeSettings,
  type ColorThemeStore,
  type KiCadColorTheme,
  type Rgba,
  type SchColorKey,
  type SchColors,
  type SchPalette,
} from './color-theme';
export {
  addToolbarItem,
  moveToolbarItem,
  parseCustomToolbar,
  removeToolbarItem,
  serializeCustomToolbar,
} from './toolbar-custom';
export { PAPER_PRESETS, expandTextVars, type PaperPreset, type TitleBlockInfo } from './page-setup';
export { backupDirFor, backupFileName, formatBackupTimestamp, selectPrunedBackups, type BackupEntry } from './backup';
export {
  CoordState,
  MeasureTool,
  boxInPolygon,
  cycleArcEditMode,
  hitVertexHandle,
  isCrossingBox,
  pointInPolygon,
  polygonHandles,
  type ArcEditMode,
  type GridPreset,
  type Pt,
  type VertexHandle,
} from './canvas-ops';
export { KICAD_MENUS, KICAD_MENU_ACTIONS, KICAD_SCOPES, KICAD_TOOLBAR, kicadIncludes } from './kicad';
export { FP_FILTER_LAYOUT, FilterState, SCH_FILTER_LAYOUT, SYM_FILTER_LAYOUT, SelectionFilter, clarifySelection } from './selection-filter';
export type { FilterKey, SelectionFilterOptions } from './selection-filter';
export { BoardAppearance } from './board-appearance';
export type { AppearanceLayerRow, AppearanceModel, AppearanceNetRow, AppearanceNets, AppearanceObjectRow, BoardAppearanceOptions, PresetEntry } from './board-appearance';
export { Dock, DOCK_MAX_WIDTH, DOCK_MIN_WIDTH, clampWidth, parseDockLayout } from './dock';
export type { DockPanelSpec, DockSide } from './dock';
export { SYMEDIT_MENUS, SYMEDIT_MENU_ACTIONS, SYMEDIT_SCOPES, SYMEDIT_TOOLBARS, SYMEDIT_TREE_ACTIONS, SYMEDIT_TREE_MENUS, symeditIncludes } from './symedit';
export { ICONS, fallbackIcon, iconElement } from './icons';
export { actionLabel, registerLabels, registerMenuLabels } from './labels';
export { Toolbar } from './toolbar';
export type { ToolbarOrientation } from './toolbar';
export { parseToolbars, toolbarActions } from './toolbar-data';
export type { ToolbarItem, ToolbarSet } from './toolbar-data';
export { MenuBar, UNSUPPORTED_TITLE } from './menubar';
export { ContextMenu } from './context-menu';
export { GRID_DEFAULTS, OVERRIDE_KEYS, PCB_GRIDS_MM, FP_GRID_PROFILE, PCB_GRID_PROFILE, SCH_GRID_PROFILE, gridLabel, gridPrefsStore, gridsPage, normalizeGridPrefs, overrideFor, parseGridSize, pcbGridLabel } from './grid-prefs';
export type { FpGridPrefs, FpOverrideKey, GridPrefs, GridPrefsOf, GridPrefsStore, GridProfile, OverrideKey, PcbGridPrefs, PcbOverrideKey } from './grid-prefs';
export {
  FP_TOOLBAR_DEFAULTS,
  PCB_TOOLBAR_DEFAULTS,
  SCH_TOOLBAR_DEFAULTS,
  SYM_TOOLBAR_DEFAULTS,
  askText,
  colorsPageSpec,
  fieldTemplatesPageSpec,
  formPageSpec,
  gridSettingsDialog,
  gridsPageSpec,
  pcbColorsPageSpec,
  fpEditorPages,
  fpPrefsStores,
  pcbEditorPages,
  pcbPrefsStores,
  pickColor,
  sharedEditorPages,
  symbolColorsPageSpec,
  toolbarsPageSpec,
  type FpPrefsStores,
  type PcbPrefsStores,
} from './preferences';
export { NEW_TEMPLATE_NAME, fieldTemplatesPage, fieldTemplatesStore, missingTemplates, moveTemplate, normalizeFieldTemplates } from './field-templates';
export type { FieldTemplate, FieldTemplatesPage, FieldTemplatesStore } from './field-templates';
export { colorPreview } from './colors-preview';
export { boardColorsPage, schematicColorsPage, symbolColorsPage } from './colors-page';
export { defaultsOf, formPage, formStore, normalizeForm } from './form-page';
export type { FieldSpec, FormSpec, FormStore, FormValues } from './form-page';
export { FP_DISPLAY_SPEC, FP_ORIGINS_SPEC, PCB_DISPLAY_SPEC, PCB_EDITING_SPEC, PCB_ORIGINS_SPEC, SCH_DISPLAY_SPEC, SCH_EDITING_SPEC, SYM_DISPLAY_SPEC, SYM_EDITING_SPEC } from './prefs-specs';
export {
  DEFAULT_FOOTPRINT_DEFAULTS,
  DEFAULT_GRAPHIC_DEFAULTS,
  FP_DEFAULT_LAYERS,
  FP_EDITING_SPEC,
  GRAPHIC_ROWS,
  footprintDefaultsStore,
  fpEditingStore,
  graphicDefaultsStore,
  normalizeFootprintDefaults,
  normalizeGraphicDefaults,
  parseMm,
} from './fp-prefs';
export type { DimensionDefaults, FootprintDefaults, FpFieldDefault, FpTextItem, GraphicDefaults, JsonStore, LayerClass, LayerClassDefaults } from './fp-prefs';
export type { PrefsPageSpec } from './preferences';
export { TOOLBAR_NAMES, toolbarNames, defaultToolbarPrefs, deleteSel, effectiveToolbar, insertAfter, moveSel, normalizeToolbarPrefs, toolbarActionChoices, toolbarPrefsStore, toolbarsPage } from './toolbar-prefs';
export type { ToolbarDefaults, ToolbarName, ToolbarPrefs, ToolbarPrefsStore } from './toolbar-prefs';
export { drawGrid, effectiveGrid, snapGridFor, type GridDrawOptions, type GridStyle, type SnapMode } from './grid-draw';
export { openLibTables, validateLibEntries } from './libtable-dialog';
export type { LibTableDialogOptions, LibTableTab } from './libtable-dialog';
export { confirmReplace, fileDialog } from './file-dialog';
export type { FileDialogEntry, FileDialogFs, FileDialogOptions, FileFilter } from './file-dialog';
export type { DynamicItem } from './popup';
export {
  SCH_CONTEXT_ACTIONS,
  SCH_CONTEXT_DYNAMIC,
  SCH_CONTEXT_GENERIC,
  SCH_CONTEXT_MENUS,
  SCH_GRID_PRESETS,
  SCH_ZOOM_PRESETS,
  composeContextMenu,
  intersectMenus,
  replaceSubmenu,
  tidySeparators,
  unitLetter,
  unitSubmenu,
  withoutEntries,
} from './sch-context';
export type { SchContextKind } from './sch-context';
export {
  PCB_CONTEXT_ACTIONS,
  PCB_CONTEXT_DYNAMIC,
  PCB_ROUTER_MENUS,
  PCB_TUNER_MENU,
  PCB_CONTEXT_GENERIC,
  PCB_CONTEXT_MENUS,
  PCB_CONTEXT_MULTI,
  PCB_GRID_PRESETS,
  composePcbContextMenu,
  lockingSubmenu,
  withLeaveGroup,
} from './pcb-context';
export type { PcbContextKind, PcbItemKind } from './pcb-context';
export { menuPaths, normLabel, parseMenuMarkdown } from './menu-data';
export {
  HOTKEY_CONTEXT_MENU,
  HOTKEY_SECTIONS,
  HotkeyEditor,
  KICAD10_ACTIONS,
  KICAD10_READONLY_HOTKEYS,
  actionInfo,
  createHotkeyStore,
  kicadKeyText,
  parseActions,
} from './hotkeys';
export type { ActionInfo, HotkeyConflict, HotkeyRow, HotkeySection, ReadonlyHotkey } from './hotkeys';
export {
  HOTKEY_DIALOG_ACTIONS,
  HotkeysPanel,
  PREFERENCES_PAGES,
  confirmHotkeyConflict,
  implementHotkeyDialogs,
  menuFriendlyNames,
  openHotkeyList,
  openPreferences,
  setHotkeyDialog,
} from './preferences';
export type { HotkeyDialogsOptions, HotkeyListOptions, HotkeysPanelOptions, PreferencesOptions, PrefsPage, SetHotkeyResult } from './preferences';
export { COORD_ROW, PropertyGrid, fmtNum, kicadLengthFormat, mergePropGroups } from './property-grid';
export type { CoordTransform, LengthUnits, PropGroup, PropRow, PropType, PropValue, PropertyGridOptions } from './property-grid';
export { TITLE_SEP, onReadOnlyVolume, projectManagerTitle, schematicTitle, sheetPathHumanReadable, symbolEditorTitle } from './title';
export type { ProjectManagerTitle, SchematicTitle, SymbolEditorTitle } from './title';
export type { MenuEntry } from './menu-data';
export {
  button as kdButton,
  CheckCtrl,
  ChoiceCtrl,
  ColorCtrl,
  ComboCtrl,
  FieldsGrid,
  formGrid,
  hbox,
  toolRow,
  SpinCtrl,
  TableGrid,
  collapsible,
  hint,
  KiDialog,
  label as kdLabel,
  LEAVE_UNCHANGED,
  lineStyleIcon,
  linkButton,
  nextFieldName,
  notebook,
  RadioCtrl,
  spacer,
  staticBox,
  svgPath,
  TEXT_ICONS,
  TextCtrl,
  ToggleCtrl,
  toggleSeparator,
  UnitCtrl,
  vbox,
} from './dialog';
export type { ChoiceOption, DialogButton, FieldRow, GridButton, GridColumn, HAlign, KiDialogOptions, VAlign } from './dialog';
export { PIN_ICONS } from './pin-icons';
export { DialogUndo } from './dialog-undo';
export type { UndoStep } from './dialog-undo';
export { evalExpr, fmtEvaluated, fmtLength, MM_PER, setLengthDigits, UNIT_LABEL } from './unit-expr';
export { COMMON_SPEC, KICAD_RECENT_KEY, MAINTENANCE_SPEC, applyCommonPrefs, commonPrefsStore, maintenanceHandlers, watchCommonPrefs } from './common-spec';
export { AutoSaver, DEFAULT_SAVE_SETTINGS, FileWatcher, backupProject, backupTime, collectProjectFiles, normalizeSaveSettings, saveSettingsStore, type AutoSaveHost, type BackupFs, type FileStamp, type SaveSettings } from './autosave';
export { createZip, extractZip, sanitizeZipPath, type ZipEntry } from './zip';
export { SearchPane, paneMatcher, sortPaneRows, type PaneRow, type PaneTab, type SearchPaneOptions } from './search-pane';
export { MessagePanel, type MessageField } from './message-panel';
export { isTextInput, readClipboardText, writeClipboardText } from './clipboard';
export { EDIT_DEFAULTS, editPrefsStore, incrementLabel, normalizeEditPrefs, type EditPrefs, type EditPrefsStore } from './edit-prefs';
export { MOUSE_DEFAULTS, TRACKPAD_SCROLL, autoPanDelta, canDragItem, dragZoomFactor, motionPans, mousePrefsStore, normalizeMousePrefs, traceCrosshair, trackCtrlKey, wheelAction, type CrosshairMode, type MousePrefs, type MousePrefsStore } from './mouse-prefs';
export { DEFAULT_USER_LAYERS, MAX_USER_LAYERS, normalizeUserLayers, userLayerIds, userLayerName, userLayersPage, userLayersPageSpec, userLayersStore } from './user-layers';
export type { UserLayerName, UserLayersPrefs, UserLayersStore } from './user-layers';
