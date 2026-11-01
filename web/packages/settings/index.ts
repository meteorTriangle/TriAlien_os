export { MemoryStorage, ScopedSettings, SETTINGS_VERSION, Settings, is, settingsStorageKey } from './settings';
export type { SettingChange, SettingDef, SettingKey, SettingsOptions, StorageLike } from './settings';
export { Shortcuts, comboId, comboText, detectPlatform, eventCombo, eventKey, formatCombo, isTextInput, parseCombo } from './shortcuts';
export type { Combo, Conflict, KeyEventLike, Platform, ShortcutDef, ShortcutsOptions } from './shortcuts';
export { THEME_SETTING, Theme, defineThemeSetting, resolveTheme } from './theme';
export type { ResolvedTheme, ThemeMode, ThemeTargets } from './theme';
