// PCB 編輯器的設計區塊動作（15-H3b，D15-28）：存成區塊、放置、連結群組的動作與 Apply Design Block Layout；
// 面板、右鍵選單、釘選、New Library…、Properties…、Delete 與庫表管理在 ../shared/design-block-ui.ts（原理圖共用）。
// 行為取自 KiCad 10.0.8 的錄製（rec-pcb37～44），每條的來源寫在函式說明；沒有量到的寫「推定」。
import { parse, type SList } from '@webos/eda-core';
import { PCB_DBLOCK_ACTIONS, PCB_DBLOCK_MENUS } from '@webos/kicad-ui';
import { blockBoardText, blockItems, groupLibId, groupName } from '@webos/pcb-core';
import { manageLibTables, readUserPathVars } from '../kicad-project/libmgr';
import { DesignBlockUiBase, libIdOf, parseLibId, type DesignBlockUiHost } from '../shared/design-block-ui';
import { applyReportDialog, errorMessage, overwriteDialog, type BlockRef, type PlaceOptions } from '../shared/design-blocks';

export interface DesignBlockHost extends Omit<DesignBlockUiHost, 'hasSelection'> {
  root(): SList;
  nets(): Map<string, number>;
  /** 板子的檔名（不含副檔名）：新區塊的預設名稱（rec-pcb41 savesel-dlg：Name 是 closeup）。 */
  boardName(): string;
  /** 選取的頂層物件（群組是群組本身）。 */
  selectionNodes(): SList[];
  /** 只選了一個群組時的群組。 */
  soleGroup(): SList | undefined;
  /** 放置區塊：複本跟著游標，點左鍵放下；`done` 在放下（true）或取消（false）後呼叫。 */
  place(blockRoot: SList, ref: BlockRef, opts: PlaceOptions, done: (placed: boolean) => void): void;
  /** Save Selection as Design Block 之後把選取變成連結到區塊的群組（一步復原）。 */
  linkSelection(items: SList[], libId: string, name: string): void;
  /** Apply Design Block Layout：每個群組套用區塊（一步復原），回傳每個群組失敗的原因（成功為 undefined）。 */
  applyLayouts(jobs: { group: SList; block: SList }[]): (string | undefined)[];
}

export class DesignBlockUi extends DesignBlockUiBase {
  constructor(private readonly host: DesignBlockHost) {
    super({ ...host, hasSelection: () => host.selectionNodes().length > 0 }, { prefix: 'pcb-editor', ext: '.kicad_pcb', menus: PCB_DBLOCK_MENUS, menuActions: PCB_DBLOCK_ACTIONS });
  }

  // ── 動作 ──

  implement(a: (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void): void {
    const blk = (): boolean => !!this.pane.selectedBlock();
    const lib = (): boolean => !!this.pane.selectedLib();
    const linked = (): SList | undefined => {
      const g = this.host.soleGroup();
      return g && groupLibId(g) ? g : undefined;
    };
    this.implementCommon(a, 'pcbnew.PcbDesignBlockControl.showDesignBlockPanel', { props: 'pcbnew.PcbDesignBlockControl.editDesignBlockProperties', del: 'pcbnew.PcbDesignBlockControl.deleteDesignBlock' });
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
    a('pcbnew.PcbDesignBlockControl.updateDesignBlockFromBoard', () => void this.updateBlock(false), blk);
    a('pcbnew.PcbDesignBlockControl.updateDesignBlockFromSelection', () => void this.updateBlock(true), () => blk() && this.host.selectionNodes().length > 0);
    a('pcbnew.InteractiveDrawing.placeLinkedDesignBlock', () => {
      const r = parseLibId(groupLibId(linked()!));
      if (r) void this.placeBlock(r);
    }, () => !!linked());
    a('pcbnew.InteractiveDrawing.saveToLinkedDesignBlock', () => void this.saveToLinked(linked()!), () => !!linked());
    const linkedSel = (): SList[] => this.host.selectionNodes().filter((n) => n.head === 'group' && !!groupLibId(n));
    a('pcbnew.InteractiveDrawing.applyDesignBlockLayout', () => void this.applyLayout(linkedSel()), () => linkedSel().length > 0);
    a('common.SuiteControl.showFootprintLibTable', () => void this.manageFootprints());
  }

  private async manageFootprints(): Promise<void> {
    const vars = await readUserPathVars(this.host.fs).catch(() => ({}));
    await this.host.modal(() => manageLibTables(this.host.fs, 'fp', this.host.projectDir(), vars));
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
    const root = this.host.root();
    const r = await this.saveNew(lib, this.host.boardName(), () => blockBoardText(root, blockItems(root, items), this.host.nets(), [], !!items));
    if (r && items) this.host.linkSelection(items, libIdOf(r), r.name);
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
    const root = this.host.root();
    await this.overwrite(r, blockBoardText(root, blockItems(root, [g]), this.host.nets(), [g], true));
    this.host.setStatus(`已存回設計區塊 ${libIdOf(r)}`);
  }

  /** Update Design Block from Board／Selection：板子（或選取）寫進選到的區塊，先確認覆蓋（rec-pcb44：訊息與 Save to Linked 相同）。 */
  private async updateBlock(selection: boolean): Promise<void> {
    const r = this.pane.selectedBlock();
    if (!r) return;
    const items = selection ? this.host.selectionNodes() : undefined;
    if (selection && !items?.length) return;
    if (!(await this.host.modal(() => overwriteDialog(`Design block '${r.name}' already has a layout.`, 'Overwrite existing layout?')))) return;
    const root = this.host.root();
    await this.overwrite(r, blockBoardText(root, blockItems(root, items), this.host.nets(), [], !!items));
    // 從選取更新後選取也變成連結到這個區塊的群組（rec-pcb44 update）
    if (items) this.host.linkSelection(items, libIdOf(r), r.name);
  }

  // ── 放置 ──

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

  /**
   * 放置區塊（右鍵 Place Design Block、雙擊、Shift+B、Place Linked Design Block）：複本跟著游標，點左鍵放下
   * （rec-pcb41 place：P1 的放置點在游標上；rec-pcb42 placemulti：多個物件時區塊的左上角在游標上，包成連結到區塊的群組）。
   * 勾了 Place repeated copies 時放下後再來一份，直到按 Esc（rec-pcb41 placerep）。放下的區塊加到 Recently Used 最前面。
   */
  async placeBlock(r: BlockRef): Promise<void> {
    if (this.placing) return;
    const text = await this.readBlock(r);
    if (text === undefined) return;
    const blockRoot = parse(text);
    const opts = { ...this.pane.options };
    const once = (): void => {
      this.placing = true;
      this.host.place(blockRoot, r, opts, (placed) => {
        this.placing = false;
        if (!placed) return;
        this.addRecent(r);
        if (opts.repeat) once();
      });
    };
    once();
  }
}
