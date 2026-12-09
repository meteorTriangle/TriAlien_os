// PCB 與原理圖編輯器共用的設計區塊動作（PCB 15-H3b D15-28；原理圖 13B D15-32）：面板的開關、右鍵選單、釘選、
// New Library…、Properties…、Delete Design Block、Recently Used 與 Manage Design Block Libraries／Configure Paths。
// 存成區塊與放置依編輯器不同，由子類別（pcb-editor/design-block-ui.ts、schematic/design-block-ui.ts）實作。
import { DBLOCK_LIB_EXT, DesignBlockLibraries, parseBlockJson, type BlockMeta, type DbContentExt, type DbFs } from '@webos/eda-core';
import { ContextMenu, KiDialog, RadioCtrl, fileDialog, type ActionManager, type DynamicItem, type MenuEntry } from '@webos/kicad-ui';
import type { Settings } from '@webos/settings';
import { configurePaths, manageLibTables, readUserPathVars, type MgrFs } from '../kicad-project/libmgr';
import type { FpNode } from './libtree';
import { DesignBlockPane, RECENT_LIB, designBlockPropertiesDialog, errorMessage, overwriteDialog, questionDialog, type BlockRef, type PlaceOptions } from './design-blocks';

export interface DesignBlockUiHost {
  fs: DbFs & MgrFs;
  settings: Settings;
  actions: ActionManager;
  projectDir(): string | null;
  /** 編輯器裡有選取（右鍵選單多出 Save／Update … from Selection）。 */
  hasSelection(): boolean;
  /** 開對話框（同一時間一個；回傳 undefined 表示沒開）。 */
  modal<T>(fn: () => Promise<T>): Promise<T | undefined>;
  setStatus(t: string): void;
  preview(canvas: HTMLCanvasElement, text: string | undefined): void;
  /** 面板開關後畫布大小改變。 */
  layoutChanged(): void;
}

/** 面板的右鍵選單（錄製的 .md）：函式庫列與區塊列，各分編輯器裡有沒有選取。 */
export interface DbMenus {
  library: MenuEntry[];
  librarySel: MenuEntry[];
  block: MenuEntry[];
  blockSel: MenuEntry[];
}

export interface DesignBlockUiConfig {
  /** 設定鍵的前綴：PCB 是 pcb-editor、原理圖是 schematic。 */
  prefix: string;
  ext: DbContentExt;
  menus: DbMenus;
  /** 選單文字 → 動作名稱。 */
  menuActions: Readonly<Record<string, string>>;
  /** 原理圖的面板多一個 Place as sheet（rec-sdb1 panel）。 */
  sheetOption?: boolean;
  /**
   * 面板放在 Dock 裡時（原理圖）由 Dock 管開關與標題列；沒給時面板自己畫標題列、開關存在設定裡（PCB）。
   */
  dock?: { isVisible(): boolean; show(v: boolean): void };
}

export const libIdOf = (r: BlockRef): string => `${r.lib}:${r.name}`;

export function parseLibId(id: string): BlockRef | undefined {
  const i = id.indexOf(':');
  return i > 0 ? { lib: id.slice(0, i), name: id.slice(i + 1) } : undefined;
}

export abstract class DesignBlockUiBase {
  readonly libs: DesignBlockLibraries;
  readonly pane: DesignBlockPane;
  private menu: ContextMenu | null = null;
  private pinned: Set<string>;
  protected recentList: BlockRef[] = [];
  private shown: boolean;
  private loaded = false;
  private readonly pinKey;
  private readonly optKey;
  private readonly shownKey;
  protected placing = false;

  constructor(
    protected readonly base: DesignBlockUiHost,
    protected readonly cfg: DesignBlockUiConfig,
  ) {
    const s = base.settings;
    const p = cfg.prefix;
    this.pinKey = s.define(`${p}.pinned-design-block-libs`, { default: [] as string[], validate: (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string') });
    const keys = ['repeat', 'group', 'keepAnnotations', ...(cfg.sheetOption ? ['sheet'] : [])];
    this.optKey = s.define(`${p}.design-block-options`, {
      default: { repeat: false, group: true, keepAnnotations: false, ...(cfg.sheetOption ? { sheet: false } : {}) } as PlaceOptions,
      validate: (v: unknown): v is PlaceOptions => typeof v === 'object' && v !== null && keys.every((k) => typeof (v as Record<string, unknown>)[k] === 'boolean'),
    });
    this.shownKey = s.define(`${p}.design-blocks-shown`, { default: false, validate: (v: unknown): v is boolean => typeof v === 'boolean' });
    this.pinned = new Set(s.get(this.pinKey));
    this.shown = cfg.dock ? cfg.dock.isVisible() : s.get(this.shownKey);
    this.libs = new DesignBlockLibraries(base.fs, { projectDir: base.projectDir() ?? undefined });
    this.pane = new DesignBlockPane({
      libs: this.libs,
      pinned: () => this.pinned,
      recent: () => this.recentList,
      place: (lib, name) => void this.placeBlock({ lib, name }),
      contextMenu: (ev, node) => this.openMenu(ev, node),
      preview: (c, t) => base.preview(c, t),
      close: () => this.show(false),
      options: { ...s.get(this.optKey) },
      saveOptions: (o) => s.set(this.optKey, { ...o }),
      ext: cfg.ext,
      caption: !cfg.dock,
    });
    if (!cfg.dock) this.pane.el.hidden = !this.shown;
    if (this.shown) this.reload();
  }

  get visible(): boolean {
    return this.cfg.dock ? this.cfg.dock.isVisible() : this.shown;
  }

  show(v: boolean): void {
    if (this.cfg.dock) {
      this.cfg.dock.show(v);
      this.dockChanged();
      return;
    }
    if (v === this.shown) return;
    this.shown = v;
    this.base.settings.set(this.shownKey, v);
    this.pane.el.hidden = !v;
    if (v) this.reload();
    this.base.layoutChanged();
    this.base.actions.notify();
  }

  /** Dock 的面板開關改變後（原理圖）：第一次打開時讀庫表。 */
  dockChanged(): void {
    if (this.visible && !this.loaded) this.reload();
  }

  private reload(): void {
    this.loaded = true;
    void this.pane.reload();
  }

  /** 換專案後重讀庫表。 */
  projectChanged(): void {
    (this.libs.o as { projectDir?: string }).projectDir = this.base.projectDir() ?? undefined;
    this.loaded = false;
    if (this.visible) this.reload();
  }

  // ── 共用的動作 ──

  protected implementCommon(a: (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void, showId: string, ids: { props: string; del: string }): void {
    const blk = (): boolean => !!this.pane.selectedBlock();
    a(showId, () => this.show(!this.visible), undefined, () => this.visible);
    a(ids.props, () => void this.editProperties(), blk);
    a(ids.del, () => void this.deleteBlock(), blk);
    a('common.SuiteControl.showDesignBLockLibTable', () => void this.manage());
    a('common.SuiteControl.configurePaths', () => void this.base.modal(() => configurePaths(this.base.fs)));
  }

  private async manage(): Promise<void> {
    const vars = await readUserPathVars(this.base.fs).catch(() => ({}));
    const changed = await this.base.modal(() => manageLibTables(this.base.fs, 'dblock', this.base.projectDir(), vars));
    if (changed) await this.pane.reload();
  }

  // ── 右鍵選單 ──

  private openMenu(ev: MouseEvent, node: FpNode | undefined): void {
    this.menu ??= new ContextMenu(this.base.actions, this.cfg.menuActions);
    const M = this.cfg.menus;
    const onBlock = node?.kind === 'fp';
    const libName = node ? (onBlock ? node.lib : node.key) : undefined;
    const pinned = !!libName && this.pinned.has(libName);
    const sel = this.base.hasSelection();
    const base: MenuEntry[] = onBlock ? (sel ? M.blockSel : M.block) : sel ? M.librarySel : M.library;
    const menu = base.map((m): MenuEntry => (m.type === 'item' && m.label === 'Pin Library' && pinned ? { ...m, label: 'Unpin Library' } : m));
    if (pinned && !menu.some((m) => m.type === 'item' && m.label === 'Unpin Library')) menu.unshift({ type: 'item', label: 'Unpin Library', key: '', checkable: false });
    const dyn: Record<string, DynamicItem> = {
      'Pin Library': { run: () => libName && this.togglePin(libName), enabled: !!libName && libName !== RECENT_LIB },
      'Unpin Library': { run: () => libName && this.togglePin(libName) },
      'New Library': { run: () => void this.newLibrary() },
      'Hide Library Tree': { run: () => this.show(false) },
    };
    this.menu.open(menu, ev.clientX, ev.clientY, dyn);
  }

  private togglePin(lib: string): void {
    if (!this.pinned.delete(lib)) this.pinned.add(lib);
    this.base.settings.set(this.pinKey, [...this.pinned]);
    this.pane.panel.refresh();
  }

  /** New Library…（rec-pcb42 lnewlib：存檔對話框「New Design Block Library」，名稱 Library.kicad_blocks，預設加到全域庫表）。 */
  private async newLibrary(): Promise<void> {
    const pd = this.base.projectDir();
    const host = new KiDialog({ title: '' });
    const radio = new RadioCtrl(host, [{ value: 'global', label: 'Add new library to global library table' }, { value: 'project', label: 'Add new library to project library table' }], 'global');
    if (!pd) radio.option(1).querySelector('input')!.disabled = true;
    const path = await this.base.modal(() =>
      fileDialog({
        title: 'New Design Block Library',
        mode: 'save',
        fs: this.base.fs,
        dir: pd ?? 'user:/',
        name: `Library${DBLOCK_LIB_EXT}`,
        filters: [{ label: `KiCad design block library paths (*${DBLOCK_LIB_EXT})`, patterns: [`*${DBLOCK_LIB_EXT}`] }],
        places: [{ label: 'Home', path: 'user:/' }],
        extra: radio.el,
      }),
    );
    if (!path) return;
    try {
      const name = await this.libs.createLibrary(path, radio.value === 'project' && pd ? 'project' : 'global');
      this.pane.panel.refresh();
      this.pane.panel.reveal(name);
    } catch (e) {
      await this.base.modal(() => errorMessage(e instanceof Error ? e.message : String(e)));
    }
  }

  // ── 區塊 ──

  /** 區塊的說明檔（沒有時是空的）。 */
  protected async metaOf(r: BlockRef): Promise<BlockMeta> {
    const b = (await this.libs.items(r.lib)).find((x) => x.name === r.name);
    return b ? { description: b.description, keywords: b.keywords, fields: b.fields } : parseBlockJson('');
  }

  /**
   * 存成新區塊的共同流程：Design Block Properties（`name` 是預設名稱）→ 同名的區塊已存在時問要不要覆蓋（rec-pcb41）→
   * 寫出內容檔與 .json，重新整理面板並選到新的區塊。回傳存下的區塊；取消時 undefined。
   */
  protected async saveNew(lib: string, name: string, content: () => string): Promise<BlockRef | undefined> {
    const props = await this.base.modal(() => designBlockPropertiesDialog({ name, description: '', keywords: '', fields: [] }, (n) => (n ? undefined : 'Design block name cannot be empty.')));
    if (!props) return undefined;
    const { name: chosen, ...meta } = props;
    if ((await this.libs.exists(lib, chosen)) && !(await this.base.modal(() => overwriteDialog(`Design block '${chosen}' already exists in library '${lib}'.`, 'Overwrite existing design block?')))) return undefined;
    await this.libs.save(lib, chosen, content(), meta, this.cfg.ext);
    await this.pane.refreshLib(lib, chosen);
    this.base.setStatus(`已存成設計區塊 ${lib}:${chosen}`);
    return { lib, name: chosen };
  }

  /** 已有的區塊寫入新的內容（`meta` 沒給時說明檔不變）。 */
  protected async overwrite(r: BlockRef, content: string, meta?: BlockMeta): Promise<void> {
    await this.libs.save(r.lib, r.name, content, meta ?? (await this.metaOf(r)), this.cfg.ext);
    await this.pane.refreshLib(r.lib, r.name);
  }

  /** Properties…（rec-pcb42 bprops：改 Keywords、加欄位 F1 後 OK → .json 更新，`"fields": {\n"F1": ""\n}`）。 */
  private async editProperties(): Promise<void> {
    const r = this.pane.selectedBlock();
    if (!r) return;
    const meta = await this.metaOf(r);
    const props = await this.base.modal(() => designBlockPropertiesDialog({ name: r.name, ...meta }, (n) => (n ? undefined : 'Design block name cannot be empty.')));
    if (!props) return;
    const { name, ...next } = props;
    if (name !== r.name) {
      if ((await this.libs.exists(r.lib, name)) && !(await this.base.modal(() => overwriteDialog(`Design block '${name}' already exists in library '${r.lib}'.`, 'Overwrite existing design block?')))) return;
      await this.libs.rename(r.lib, r.name, name, next);
    } else await this.libs.save(r.lib, name, undefined, next);
    await this.pane.refreshLib(r.lib, name);
  }

  /** Delete Design Block（rec-pcb42 bdelete：Question「Delete design block 'blk2' in library 'TestBlocks' from disk?」Yes／No）。 */
  private async deleteBlock(): Promise<void> {
    const r = this.pane.selectedBlock();
    if (!r) return;
    if (!(await this.base.modal(() => questionDialog(`Delete design block '${r.name}' in library '${r.lib}' from disk?`)))) return;
    await this.libs.remove(r.lib, r.name);
    this.recentList = this.recentList.filter((x) => libIdOf(x) !== libIdOf(r));
    await this.pane.refreshLib(r.lib);
  }

  // ── 放置 ──

  /** 讀出區塊的內容檔；讀不到時顯示 KiCad 的錯誤（推定的訊息）並回傳 undefined。 */
  protected async readBlock(r: BlockRef): Promise<string | undefined> {
    try {
      return await this.libs.read(r.lib, r.name, this.cfg.ext);
    } catch {
      await this.base.modal(() => errorMessage(`Design block '${r.name}' not found in library '${r.lib}'.`));
      return undefined;
    }
  }

  /** 放下的區塊加到 Recently Used 最前面（最多 10 個）。 */
  protected addRecent(r: BlockRef): void {
    this.recentList = [r, ...this.recentList.filter((x) => libIdOf(x) !== libIdOf(r))].slice(0, 10);
    this.pane.panel.refresh();
  }

  abstract placeBlock(r: BlockRef): Promise<void>;
}
