// PCB 編輯器的設計區塊動作（15-H3b，D15-28）：Design Blocks 面板、面板的右鍵選單、存成區塊、放置、連結群組的動作，
// 以及 Preferences › Configure Paths／Manage Footprint Libraries／Manage Design Block Libraries。
// 行為取自 KiCad 10.0.8 的錄製（rec-pcb37～44），每條的來源寫在函式說明；沒有量到的寫「推定」。
import { parse, type SList } from '@webos/eda-core';
import { ContextMenu, KiDialog, PCB_DBLOCK_ACTIONS, PCB_DBLOCK_MENUS, RadioCtrl, fileDialog, type ActionManager, type DynamicItem, type MenuEntry } from '@webos/kicad-ui';
import { DBLOCK_LIB_EXT, DesignBlockLibraries, blockBoardText, blockItems, groupLibId, groupName, parseBlockJson, type BlockMeta, type DbFs } from '@webos/pcb-core';
import type { Settings } from '@webos/settings';
import { configurePaths, manageLibTables, readUserPathVars, type MgrFs } from '../kicad-project/libmgr';
import type { FpNode } from '../shared/libtree';
import { DesignBlockPane, RECENT_LIB, applyReportDialog, designBlockPropertiesDialog, errorMessage, overwriteDialog, questionDialog, type BlockRef, type PlaceOptions } from './design-blocks';

export interface DesignBlockHost {
  fs: DbFs & MgrFs;
  settings: Settings;
  actions: ActionManager;
  root(): SList;
  nets(): Map<string, number>;
  /** 板子的檔名（不含副檔名）：新區塊的預設名稱（rec-pcb41 savesel-dlg：Name 是 closeup）。 */
  boardName(): string;
  projectDir(): string | null;
  /** 選取的頂層物件（群組是群組本身）。 */
  selectionNodes(): SList[];
  /** 只選了一個群組時的群組。 */
  soleGroup(): SList | undefined;
  /** 開對話框（同一時間一個；回傳 undefined 表示沒開）。 */
  modal<T>(fn: () => Promise<T>): Promise<T | undefined>;
  setStatus(t: string): void;
  preview(canvas: HTMLCanvasElement, text: string | undefined): void;
  /** 放置區塊：複本跟著游標，點左鍵放下；`done` 在放下（true）或取消（false）後呼叫。 */
  place(blockRoot: SList, ref: BlockRef, opts: PlaceOptions, done: (placed: boolean) => void): void;
  /** Save Selection as Design Block 之後把選取變成連結到區塊的群組（一步復原）。 */
  linkSelection(items: SList[], libId: string, name: string): void;
  /** Apply Design Block Layout：每個群組套用區塊（一步復原），回傳每個群組失敗的原因（成功為 undefined）。 */
  applyLayouts(jobs: { group: SList; block: SList }[]): (string | undefined)[];
  /** 面板開關後畫布大小改變。 */
  layoutChanged(): void;
}

const libIdOf = (r: BlockRef): string => `${r.lib}:${r.name}`;

function parseLibId(id: string): BlockRef | undefined {
  const i = id.indexOf(':');
  return i > 0 ? { lib: id.slice(0, i), name: id.slice(i + 1) } : undefined;
}

export class DesignBlockUi {
  readonly libs: DesignBlockLibraries;
  readonly pane: DesignBlockPane;
  private menu: ContextMenu | null = null;
  private pinned: Set<string>;
  private recentList: BlockRef[] = [];
  private shown: boolean;
  private readonly pinKey;
  private readonly optKey;
  private readonly shownKey;
  private placing = false;

  constructor(private readonly host: DesignBlockHost) {
    const s = host.settings;
    this.pinKey = s.define('pcb-editor.pinned-design-block-libs', { default: [] as string[], validate: (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string') });
    this.optKey = s.define('pcb-editor.design-block-options', {
      default: { repeat: false, group: true, keepAnnotations: false } as PlaceOptions,
      validate: (v: unknown): v is PlaceOptions => typeof v === 'object' && v !== null && ['repeat', 'group', 'keepAnnotations'].every((k) => typeof (v as Record<string, unknown>)[k] === 'boolean'),
    });
    this.shownKey = s.define('pcb-editor.design-blocks-shown', { default: false, validate: (v: unknown): v is boolean => typeof v === 'boolean' });
    this.pinned = new Set(s.get(this.pinKey));
    this.shown = s.get(this.shownKey);
    this.libs = new DesignBlockLibraries(host.fs, { projectDir: host.projectDir() ?? undefined });
    this.pane = new DesignBlockPane({
      libs: this.libs,
      pinned: () => this.pinned,
      recent: () => this.recentList,
      place: (lib, name) => void this.placeBlock({ lib, name }),
      contextMenu: (ev, node) => this.openMenu(ev, node),
      preview: (c, t) => host.preview(c, t),
      close: () => this.show(false),
      options: { ...s.get(this.optKey) },
      saveOptions: (o) => s.set(this.optKey, { ...o }),
    });
    this.pane.el.hidden = !this.shown;
    if (this.shown) void this.pane.reload();
  }

  get visible(): boolean {
    return this.shown;
  }

  show(v: boolean): void {
    if (v === this.shown) return;
    this.shown = v;
    this.host.settings.set(this.shownKey, v);
    this.pane.el.hidden = !v;
    if (v) void this.pane.reload();
    this.host.layoutChanged();
    this.host.actions.notify();
  }

  /** 換專案（開另一塊板）後重讀庫表。 */
  projectChanged(): void {
    (this.libs.o as { projectDir?: string }).projectDir = this.host.projectDir() ?? undefined;
    if (this.shown) void this.pane.reload();
  }

  // ── 動作 ──

  implement(a: (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void): void {
    const blk = (): boolean => !!this.pane.selectedBlock();
    const lib = (): boolean => !!this.pane.selectedLib();
    const linked = (): SList | undefined => {
      const g = this.host.soleGroup();
      return g && groupLibId(g) ? g : undefined;
    };
    a('pcbnew.PcbDesignBlockControl.showDesignBlockPanel', () => this.show(!this.shown), undefined, () => this.shown);
    a('pcbnew.InteractiveDrawing.placeDesignBlock', () => {
      const r = this.pane.selectedBlock();
      if (r) void this.placeBlock(r);
      else {
        // 推定：沒有選到區塊時打開面板、游標在搜尋框
        this.show(true);
        this.pane.panel.focusSearch();
      }
    });
    a('pcbnew.PcbDesignBlockControl.saveBoardAsDesignBlock', () => void this.saveAsBlock(false), lib);
    a('pcbnew.PcbDesignBlockControl.saveSelectionAsDesignBlock', () => void this.saveAsBlock(true), () => lib() && this.host.selectionNodes().length > 0);
    a('pcbnew.PcbDesignBlockControl.editDesignBlockProperties', () => void this.editProperties(), blk);
    a('pcbnew.PcbDesignBlockControl.deleteDesignBlock', () => void this.deleteBlock(), blk);
    a('pcbnew.PcbDesignBlockControl.updateDesignBlockFromBoard', () => void this.updateBlock(false), blk);
    a('pcbnew.PcbDesignBlockControl.updateDesignBlockFromSelection', () => void this.updateBlock(true), () => blk() && this.host.selectionNodes().length > 0);
    a('pcbnew.InteractiveDrawing.placeLinkedDesignBlock', () => {
      const r = parseLibId(groupLibId(linked()!));
      if (r) void this.placeBlock(r);
    }, () => !!linked());
    a('pcbnew.InteractiveDrawing.saveToLinkedDesignBlock', () => void this.saveToLinked(linked()!), () => !!linked());
    const linkedSel = (): SList[] => this.host.selectionNodes().filter((n) => n.head === 'group' && !!groupLibId(n));
    a('pcbnew.InteractiveDrawing.applyDesignBlockLayout', () => void this.applyLayout(linkedSel()), () => linkedSel().length > 0);
    a('common.SuiteControl.showDesignBLockLibTable', () => void this.manage('dblock'));
    a('common.SuiteControl.showFootprintLibTable', () => void this.manage('fp'));
    a('common.SuiteControl.configurePaths', () => void this.host.modal(() => configurePaths(this.host.fs)));
  }

  private async manage(which: 'fp' | 'dblock'): Promise<void> {
    const vars = await readUserPathVars(this.host.fs).catch(() => ({}));
    const changed = await this.host.modal(() => manageLibTables(this.host.fs, which, this.host.projectDir(), vars));
    if (changed && which === 'dblock') await this.pane.reload();
  }

  // ── 右鍵選單 ──

  private openMenu(ev: MouseEvent, node: FpNode | undefined): void {
    this.menu ??= new ContextMenu(this.host.actions, PCB_DBLOCK_ACTIONS);
    const onBlock = node?.kind === 'fp';
    const libName = node ? (onBlock ? node.lib : node.key) : undefined;
    const pinned = !!libName && this.pinned.has(libName);
    const sel = this.host.selectionNodes().length > 0;
    const base: MenuEntry[] = onBlock ? (sel ? PCB_DBLOCK_MENUS.blockSel : PCB_DBLOCK_MENUS.block) : sel ? PCB_DBLOCK_MENUS.librarySel : PCB_DBLOCK_MENUS.library;
    const menu = base.filter((m) => !(m.type === 'item' && m.label === 'Pin Library' && pinned)).map((m): MenuEntry => (m.type === 'item' && m.label === 'Pin Library' && pinned ? { ...m, label: 'Unpin Library' } : m));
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
    this.host.settings.set(this.pinKey, [...this.pinned]);
    this.pane.panel.refresh();
  }

  /** New Library…（rec-pcb42 lnewlib：存檔對話框「New Design Block Library」，名稱 Library.kicad_blocks，預設加到全域庫表）。 */
  private async newLibrary(): Promise<void> {
    const pd = this.host.projectDir();
    const host = new KiDialog({ title: '' });
    const radio = new RadioCtrl(host, [{ value: 'global', label: 'Add new library to global library table' }, { value: 'project', label: 'Add new library to project library table' }], 'global');
    if (!pd) radio.option(1).querySelector('input')!.disabled = true;
    const path = await this.host.modal(() =>
      fileDialog({
        title: 'New Design Block Library',
        mode: 'save',
        fs: this.host.fs,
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
      await this.host.modal(() => errorMessage(e instanceof Error ? e.message : String(e)));
    }
  }

  // ── 存成區塊 ──

  /**
   * Save Board／Selection as Design Block（rec-pcb41 saveboard／savesel）：Design Block Properties（Name 預設是板名），
   * 同名的區塊已存在時問要不要覆蓋；寫出 .kicad_pcb 與 .json。存選取時選到的物件在板上變成連結到區塊的群組。
   */
  private async saveAsBlock(selection: boolean): Promise<void> {
    const lib = this.pane.selectedLib();
    if (!lib) return;
    const items = selection ? this.host.selectionNodes() : undefined;
    if (selection && !items?.length) return;
    const props = await this.host.modal(() => designBlockPropertiesDialog({ name: this.host.boardName(), description: '', keywords: '', fields: [] }, (n) => (n ? undefined : 'Design block name cannot be empty.')));
    if (!props) return;
    const { name, ...meta } = props;
    if ((await this.libs.exists(lib, name)) && !(await this.host.modal(() => overwriteDialog(`Design block '${name}' already exists in library '${lib}'.`, 'Overwrite existing design block?')))) return;
    const root = this.host.root();
    await this.libs.save(lib, name, blockBoardText(root, blockItems(root, items), this.host.nets(), [], !!items), meta);
    if (items) this.host.linkSelection(items, libIdOf({ lib, name }), name);
    await this.pane.refreshLib(lib, name);
    this.host.setStatus(`已存成設計區塊 ${lib}:${name}`);
  }

  /**
   * Save to Linked Design Block（rec-pcb42 savelinked）：群組的成員（含子群組，不含群組本身）寫回連結的區塊；
   * 區塊已有板子時先問「Design block 'X' already has a layout.／Overwrite existing layout?」。說明檔不變。
   */
  private async saveToLinked(g: SList): Promise<void> {
    const r = parseLibId(groupLibId(g));
    if (!r || !this.libs.info(r.lib)) return void (await this.host.modal(() => errorMessage(`Design block library '${r?.lib ?? ''}' not found.`)));
    const has = await this.libs.readBoard(r.lib, r.name).then(() => true, () => false);
    if (has && !(await this.host.modal(() => overwriteDialog(`Design block '${r.name}' already has a layout.`, 'Overwrite existing layout?')))) return;
    const meta = (await this.libs.items(r.lib)).find((b) => b.name === r.name) ?? { description: '', keywords: '', fields: [] };
    const root = this.host.root();
    await this.libs.save(r.lib, r.name, blockBoardText(root, blockItems(root, [g]), this.host.nets(), [g], true), { description: meta.description, keywords: meta.keywords, fields: meta.fields });
    await this.pane.refreshLib(r.lib, r.name);
    this.host.setStatus(`已存回設計區塊 ${libIdOf(r)}`);
  }

  /** Update Design Block from Board／Selection：板子（或選取）寫進選到的區塊，先確認覆蓋（rec-pcb44：訊息與 Save to Linked 相同）。 */
  private async updateBlock(selection: boolean): Promise<void> {
    const r = this.pane.selectedBlock();
    if (!r) return;
    const items = selection ? this.host.selectionNodes() : undefined;
    if (selection && !items?.length) return;
    if (!(await this.host.modal(() => overwriteDialog(`Design block '${r.name}' already has a layout.`, 'Overwrite existing layout?')))) return;
    const meta = (await this.libs.items(r.lib)).find((b) => b.name === r.name) ?? { description: '', keywords: '', fields: [] };
    const root = this.host.root();
    await this.libs.save(r.lib, r.name, blockBoardText(root, blockItems(root, items), this.host.nets(), [], !!items), { description: meta.description, keywords: meta.keywords, fields: meta.fields });
    // 從選取更新後選取也變成連結到這個區塊的群組（rec-pcb44 update）
    if (items) this.host.linkSelection(items, libIdOf(r), r.name);
    await this.pane.refreshLib(r.lib, r.name);
  }

  /** Properties…（rec-pcb42 bprops：改 Keywords、加欄位 F1 後 OK → .json 更新，`"fields": {\n"F1": ""\n}`）。 */
  private async editProperties(): Promise<void> {
    const r = this.pane.selectedBlock();
    if (!r) return;
    const cur = (await this.libs.items(r.lib)).find((b) => b.name === r.name);
    const meta: BlockMeta = cur ? { description: cur.description, keywords: cur.keywords, fields: cur.fields } : parseBlockJson('');
    const props = await this.host.modal(() => designBlockPropertiesDialog({ name: r.name, ...meta }, (n) => (n ? undefined : 'Design block name cannot be empty.')));
    if (!props) return;
    const { name, ...next } = props;
    if (name !== r.name) {
      if ((await this.libs.exists(r.lib, name)) && !(await this.host.modal(() => overwriteDialog(`Design block '${name}' already exists in library '${r.lib}'.`, 'Overwrite existing design block?')))) return;
      await this.libs.rename(r.lib, r.name, name, next);
    } else await this.libs.save(r.lib, name, undefined, next);
    await this.pane.refreshLib(r.lib, name);
  }

  /** Delete Design Block（rec-pcb42 bdelete：Question「Delete design block 'blk2' in library 'TestBlocks' from disk?」Yes／No）。 */
  private async deleteBlock(): Promise<void> {
    const r = this.pane.selectedBlock();
    if (!r) return;
    if (!(await this.host.modal(() => questionDialog(`Delete design block '${r.name}' in library '${r.lib}' from disk?`)))) return;
    await this.libs.remove(r.lib, r.name);
    this.recentList = this.recentList.filter((x) => libIdOf(x) !== libIdOf(r));
    await this.pane.refreshLib(r.lib);
  }

  // ── 放置 ──

  /**
   * 放置區塊（右鍵 Place Design Block、雙擊、Shift+B、Place Linked Design Block）：複本跟著游標，點左鍵放下
   * （rec-pcb41 place：P1 的放置點在游標上；rec-pcb42 placemulti：多個物件時區塊的左上角在游標上，包成連結到區塊的群組）。
   * 勾了 Place repeated copies 時放下後再來一份，直到按 Esc（rec-pcb41 placerep）。放下的區塊加到 Recently Used 最前面。
   */
  /**
   * Apply Design Block Layout（rec-pcb45）：選到的每個連結群組套用它的區塊。全部成功時不開對話框（apply1～4）；
   * 有失敗時開報告（rec-pcb44 apply：「Applied design block layout to 0 of 1 group(s).」與失敗的群組）。
   */
  private async applyLayout(groups: SList[]): Promise<void> {
    if (!groups.length) return;
    const fails: [string, string][] = [];
    const jobs: { group: SList; block: SList }[] = [];
    for (const g of groups) {
      const r = parseLibId(groupLibId(g));
      const text = r && this.libs.info(r.lib) ? await this.libs.readBoard(r.lib, r.name).catch(() => undefined) : undefined;
      // 推定：讀不到區塊時的原因（沒有量）
      if (text === undefined) fails.push([groupName(g) || groupLibId(g), 'Design block not found']);
      else jobs.push({ group: g, block: parse(text) });
    }
    const res = jobs.length ? this.host.applyLayouts(jobs) : [];
    res.forEach((e, i) => e && fails.push([groupName(jobs[i]!.group) || groupLibId(jobs[i]!.group), e]));
    if (fails.length) await this.host.modal(() => applyReportDialog(groups.length - fails.length, groups.length, fails));
  }

  async placeBlock(r: BlockRef): Promise<void> {
    if (this.placing) return;
    let text: string;
    try {
      text = await this.libs.readBoard(r.lib, r.name);
    } catch {
      return void (await this.host.modal(() => errorMessage(`Design block '${r.name}' not found in library '${r.lib}'.`)));
    }
    const blockRoot = parse(text);
    const opts = { ...this.pane.options };
    const once = (): void => {
      this.placing = true;
      this.host.place(blockRoot, r, opts, (placed) => {
        this.placing = false;
        if (!placed) return;
        this.recentList = [r, ...this.recentList.filter((x) => libIdOf(x) !== libIdOf(r))].slice(0, 10);
        this.pane.panel.refresh();
        if (opts.repeat) once();
      });
    };
    once();
  }
}
