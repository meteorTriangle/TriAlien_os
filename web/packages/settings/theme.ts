// 主題（淺色／深色／自動）：把解析後的主題寫在 <html data-theme="light|dark">，由 CSS 依屬性切換變數。
import { is, type SettingKey, type Settings } from './settings';

export type ThemeMode = 'light' | 'dark' | 'auto';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_SETTING = 'ui.theme';

export function resolveTheme(mode: ThemeMode, prefersDark: boolean): ResolvedTheme {
  return mode === 'auto' ? (prefersDark ? 'dark' : 'light') : mode;
}

/** 在設定中宣告主題鍵（預設 auto）。 */
export function defineThemeSetting(settings: Settings): SettingKey<ThemeMode> {
  return settings.define<ThemeMode>(THEME_SETTING, { default: 'auto', validate: is.oneOf<ThemeMode>('light', 'dark', 'auto') });
}

export interface ThemeTargets {
  root: { setAttribute(name: string, value: string): void };
  matchMedia?: (query: string) => {
    matches: boolean;
    addEventListener(type: 'change', fn: () => void): void;
    removeEventListener(type: 'change', fn: () => void): void;
  };
}

export class Theme {
  private key: SettingKey<ThemeMode>;
  private mql: ReturnType<NonNullable<ThemeTargets['matchMedia']>> | null;
  private listeners = new Set<(t: ResolvedTheme) => void>();
  private offSettings: () => void;
  private onMedia = () => this.apply();
  resolved: ResolvedTheme = 'light';

  /** 套用目前設定，並在設定或系統主題改變時自動更新。 */
  constructor(
    private settings: Settings,
    private targets: ThemeTargets,
  ) {
    this.key = defineThemeSetting(settings);
    this.mql = targets.matchMedia?.('(prefers-color-scheme: dark)') ?? null;
    this.mql?.addEventListener('change', this.onMedia);
    this.offSettings = settings.onKey(this.key, () => this.apply());
    this.apply();
  }

  get mode(): ThemeMode {
    return this.settings.get(this.key);
  }

  setMode(mode: ThemeMode): void {
    this.settings.set(this.key, mode);
  }

  on(fn: (t: ResolvedTheme) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  dispose(): void {
    this.mql?.removeEventListener('change', this.onMedia);
    this.offSettings();
    this.listeners.clear();
  }

  private apply() {
    const next = resolveTheme(this.mode, this.mql?.matches ?? false);
    this.targets.root.setAttribute('data-theme', next);
    const changed = next !== this.resolved;
    this.resolved = next;
    if (changed) for (const fn of [...this.listeners]) fn(next);
  }
}
