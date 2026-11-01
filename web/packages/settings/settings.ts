// 設定儲存：有型別的鍵、預設值、驗證、變更事件，以 localStorage（可注入）持久化。
// 儲存格式：{ "v": 1, "values": { "<鍵>": 值 }, ...其他頂層欄位 }。未知的鍵與頂層欄位在寫回時原樣保留，
// 所以舊版／新版程式碼共用同一份資料時不會互相洗掉設定。

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();

  getItem(key: string) {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.map.set(key, value);
  }

  removeItem(key: string) {
    this.map.delete(key);
  }
}

export const SETTINGS_VERSION = 1;

/** 使用者設定在 localStorage 中的鍵（殼層與各 App 共用，依使用者分開）。 */
export const settingsStorageKey = (userId: string) => `webos.settings.v1:${userId}`;

export interface SettingDef<T> {
  default: T;
  /** 判斷儲存的值是否合法；不合法時 get() 回傳預設值（不會覆寫儲存的資料）。 */
  validate: (v: unknown) => v is T;
}

/** 有型別的設定鍵，由 `Settings.define` 建立。 */
export interface SettingKey<T> {
  readonly key: string;
  readonly def: SettingDef<T>;
}

export interface SettingChange {
  key: string;
  value: unknown;
  oldValue: unknown;
}

export interface SettingsOptions {
  storage: StorageLike;
  /** localStorage 的鍵，例如 `webos.settings.v1:<user_id>`。 */
  storageKey: string;
}

const KEY_RE = /^[A-Za-z0-9_.-]{1,128}$/;

type Raw = Record<string, unknown>;

const isRecord = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 常用的驗證器。 */
export const is = {
  string: (v: unknown): v is string => typeof v === 'string',
  boolean: (v: unknown): v is boolean => typeof v === 'boolean',
  number: (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v),
  oneOf:
    <T extends string>(...values: T[]) =>
    (v: unknown): v is T =>
      typeof v === 'string' && (values as string[]).includes(v),
  /** 值為字串的物件（鍵不可為 __proto__）。 */
  stringRecord: (v: unknown): v is Record<string, string> =>
    isRecord(v) && Object.entries(v).every(([k, x]) => k !== '__proto__' && typeof x === 'string'),
};

export class Settings {
  private raw: Raw = {};
  /** 其餘頂層欄位（版本以外），原樣保留。 */
  private extra: Raw = {};
  private defs = new Map<string, SettingDef<unknown>>();
  private listeners = new Set<(c: SettingChange) => void>();
  private storage: StorageLike;
  private storageKey: string;

  constructor(opts: SettingsOptions) {
    this.storage = opts.storage;
    this.storageKey = opts.storageKey;
    this.load();
  }

  /** 宣告一個設定。同一個鍵重複宣告會丟出錯誤。 */
  define<T>(key: string, def: SettingDef<T>): SettingKey<T> {
    if (!KEY_RE.test(key)) throw new Error(`invalid setting key: ${key}`);
    if (this.defs.has(key)) throw new Error(`setting already defined: ${key}`);
    this.defs.set(key, def as SettingDef<unknown>);
    return { key, def };
  }

  get<T>(k: SettingKey<T>): T {
    if (Object.hasOwn(this.raw, k.key) && k.def.validate(this.raw[k.key])) return this.raw[k.key] as T;
    return k.def.default;
  }

  /** 寫入設定；值不合法時丟出 TypeError。值與目前相同時不做任何事。 */
  set<T>(k: SettingKey<T>, value: T): void {
    if (!k.def.validate(value)) throw new TypeError(`invalid value for setting ${k.key}`);
    this.mutate(k.key, () => ({ value }));
  }

  /** 還原為預設值（移除儲存的值）。 */
  reset(k: SettingKey<unknown>): void {
    this.mutate(k.key, () => null);
  }

  /** 讀取任何鍵的原始值（包含尚未宣告的鍵）；沒有時回傳 undefined。 */
  getRaw(key: string): unknown {
    return Object.hasOwn(this.raw, key) ? this.raw[key] : undefined;
  }

  /** 目前儲存的所有鍵（含未知的鍵）。 */
  keys(): string[] {
    return Object.keys(this.raw);
  }

  /** 以命名空間前綴建立視圖：`ns('editor').define('wrap', …)` 的鍵為 `editor.wrap`。 */
  ns(prefix: string): ScopedSettings {
    return new ScopedSettings(this, prefix);
  }

  on(fn: (c: SettingChange) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 只監聽單一鍵。 */
  onKey<T>(k: SettingKey<T>, fn: (value: T, oldValue: T) => void): () => void {
    return this.on((c) => {
      if (c.key === k.key) fn(this.get(k), k.def.validate(c.oldValue) ? c.oldValue : k.def.default);
    });
  }

  /** 從儲存空間重新讀取（其他視窗可能已修改）；對有變動的鍵發出事件。 */
  reload(): void {
    const before = this.raw;
    this.load();
    const keys = new Set([...Object.keys(before), ...Object.keys(this.raw)]);
    for (const key of keys) {
      const a = Object.hasOwn(before, key) ? before[key] : undefined;
      const b = Object.hasOwn(this.raw, key) ? this.raw[key] : undefined;
      if (JSON.stringify(a) !== JSON.stringify(b)) this.emit({ key, value: b, oldValue: a });
    }
  }

  /** 其他視窗（同源 iframe 或分頁）修改設定時自動 reload；回傳取消監聽的函式。 */
  watch(target: { addEventListener(type: 'storage', fn: (ev: { key: string | null }) => void): void; removeEventListener(type: 'storage', fn: (ev: { key: string | null }) => void): void }): () => void {
    const fn = (ev: { key: string | null }) => {
      if (ev.key === null || ev.key === this.storageKey) this.reload();
    };
    target.addEventListener('storage', fn);
    return () => target.removeEventListener('storage', fn);
  }

  private mutate(key: string, change: () => { value: unknown } | null) {
    // 先重新讀取，避免覆蓋其他視窗剛寫入的其他鍵。
    this.load();
    const old = Object.hasOwn(this.raw, key) ? this.raw[key] : undefined;
    const r = change();
    if (r === null ? old === undefined : JSON.stringify(old) === JSON.stringify(r.value)) return;
    if (r === null) delete this.raw[key];
    else this.raw[key] = r.value;
    this.save();
    this.emit({ key, value: r === null ? undefined : r.value, oldValue: old });
  }

  private load() {
    let parsed: unknown = null;
    try {
      const s = this.storage.getItem(this.storageKey);
      if (s) parsed = JSON.parse(s);
    } catch {
      parsed = null;
    }
    this.raw = Object.create(null) as Raw;
    this.extra = {};
    if (!isRecord(parsed)) return;
    // 沒有版本或結構不同的舊資料：整份視為 values（遷移）。
    const values = isRecord(parsed.values) && typeof parsed.v === 'number' ? parsed.values : parsed;
    for (const [k, v] of Object.entries(values)) if (k !== '__proto__') this.raw[k] = v;
    if (values === parsed.values) for (const [k, v] of Object.entries(parsed)) if (k !== 'v' && k !== 'values' && k !== '__proto__') this.extra[k] = v;
  }

  private save() {
    try {
      this.storage.setItem(this.storageKey, JSON.stringify({ ...this.extra, v: SETTINGS_VERSION, values: this.raw }));
    } catch {
      // 儲存空間已滿或被停用：設定只在這個分頁有效
    }
  }

  private emit(c: SettingChange) {
    for (const fn of [...this.listeners]) fn(c);
  }
}

export class ScopedSettings {
  constructor(
    private root: Settings,
    private prefix: string,
  ) {}

  define<T>(name: string, def: SettingDef<T>): SettingKey<T> {
    return this.root.define(`${this.prefix}.${name}`, def);
  }

  get<T>(k: SettingKey<T>): T {
    return this.root.get(k);
  }

  set<T>(k: SettingKey<T>, value: T): void {
    this.root.set(k, value);
  }
}
