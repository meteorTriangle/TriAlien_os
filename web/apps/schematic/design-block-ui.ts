// 原理圖編輯器的設計區塊（13B，D15-32）：Design Blocks 面板（停在右側的 Dock）、存成區塊、從圖紙／選取更新、放置與
// 連結群組的動作。面板、右鍵選單、釘選、New Library…、Properties…、Delete 與庫表管理和 PCB 共用（../shared/design-block-ui.ts）。
// 行為取自 KiCad 10.0.8 的錄製（scripts/kicad10-ui/dialogs/rec-sdb1.sh、rec-sdb2.sh）；沒有量到的寫「推定」。
import { DBLOCK_SCH_EXT, groupLibId, type SList } from '@webos/eda-core';
import { SCH_DBLOCK_ACTIONS, SCH_DBLOCK_MENUS } from '@webos/kicad-ui';
import { DesignBlockUiBase, libIdOf, parseLibId, type DesignBlockUiHost } from '../shared/design-block-ui';
import { designBlockPropertiesDialog, errorMessage, overwriteDialog, type BlockRef, type PlaceOptions } from '../shared/design-blocks';

export interface SchDesignBlockHost extends DesignBlockUiHost {
  /** 目前圖紙存檔的內容（Save Current Sheet as Design Block、Update Design Block from Current Sheet）。 */
  sheetText(): string;
  /** 新區塊的預設名稱：目前圖紙的名稱（rec-sdb1 savesheet-dlg：根圖紙是 Root）。 */
  sheetName(): string;
  /** 選取的頂層物件（群組整組選到時是群組本身）。 */
  selectionTops(): SList[];
  /** Save Selection as Design Block 寫出的內容。 */
  selectionText(): string;
  /** 存選取之後把選取包成連結到區塊的群組（rec-sdb1 blk1-src）。 */
  linkSelection(name: string, libId: string): void;
  /** 放置區塊：複本跟著游標，點左鍵放下；`done` 在放下（true）或取消（false）後呼叫。 */
  place(text: string, ref: BlockRef, opts: PlaceOptions, done: (placed: boolean) => void): void;
  /** Place as sheet：區塊複製成專案裡的子圖，畫一張圖紙引用它。 */
  placeSheet(text: string, ref: BlockRef, opts: PlaceOptions, done: (placed: boolean) => void): void;
  /** 只選了一個群組時的群組。 */
  soleGroup(): SList | undefined;
  /** Save to Linked Design Block 寫出的內容（群組的成員，不含群組本身）。 */
  groupText(g: SList): string;
}

export class SchDesignBlockUi extends DesignBlockUiBase {
  constructor(
    private readonly host: SchDesignBlockHost,
    dock: { isVisible(): boolean; show(v: boolean): void },
  ) {
    super(host, { prefix: 'schematic', ext: DBLOCK_SCH_EXT, menus: SCH_DBLOCK_MENUS, menuActions: SCH_DBLOCK_ACTIONS, sheetOption: true, dock });
  }

  implement(a: (id: string, run: () => void, enabled?: () => boolean, checked?: () => boolean) => void): void {
    const blk = (): boolean => !!this.pane.selectedBlock();
    const lib = (): boolean => !!this.pane.selectedLib();
    const sel = (): boolean => this.host.hasSelection();
    const linked = (): SList | undefined => {
      const g = this.host.soleGroup();
      return g && groupLibId(g) ? g : undefined;
    };
    this.implementCommon(a, 'eeschema.SchDesignBlockControl.showDesignBlockPanel', { props: 'eeschema.SchDesignBlockControl.editDesignBlockProperties', del: 'eeschema.SchDesignBlockControl.deleteDesignBlock' });
    a('eeschema.InteractiveDrawing.placeDesignBlock', () => {
      const r = this.pane.selectedBlock();
      if (r) void this.placeBlock(r);
      else {
        // 推定：沒有選到區塊時打開面板、游標在搜尋框（同 PCB）
        this.show(true);
        this.pane.panel.focusSearch();
      }
    });
    a('eeschema.SchDesignBlockControl.saveSheetAsDesignBlock', () => void this.saveSheet(), lib);
    a('eeschema.SchDesignBlockControl.saveSelectionAsDesignBlock', () => void this.saveSelection(), () => lib() && sel());
    a('eeschema.SchDesignBlockControl.updateDesignBlockFromSheet', () => void this.update(false), blk);
    a('eeschema.SchDesignBlockControl.updateDesignBlockFromSelection', () => void this.update(true), () => blk() && sel());
    a('eeschema.InteractiveDrawing.placeLinkedDesignBlock', () => {
      const r = parseLibId(groupLibId(linked()!));
      if (r) void this.placeBlock(r);
    }, () => !!linked());
    a('eeschema.InteractiveDrawing.saveToLinkedDesignBlock', () => void this.saveToLinked(linked()!), () => !!linked());
  }

  /** Save Current Sheet as Design Block（rec-sdb1 savesheet：Name 預設 Root；寫出的檔就是這張圖存檔的內容）。 */
  private async saveSheet(): Promise<void> {
    const lib = this.pane.selectedLib();
    if (lib) await this.saveNew(lib, this.host.sheetName(), () => this.host.sheetText());
  }

  /** Save Selection as Design Block（rec-sdb1 blk1）：存完之後選取包成連結到區塊的群組（只選了一個群組時不動，blk2）。 */
  private async saveSelection(): Promise<void> {
    const lib = this.pane.selectedLib();
    if (!lib || !this.host.hasSelection()) return;
    const text = this.host.selectionText();
    const r = await this.saveNew(lib, this.host.sheetName(), () => text);
    if (r) this.host.linkSelection(r.name, libIdOf(r));
  }

  /**
   * Update Design Block from Current Sheet／Selection（rec-sdb2 upsheet）：Confirmation「Design block 'blk1' already has a
   * schematic.／Overwrite existing schematic?」→ Design Block Properties（Name 唯讀）→ OK 才寫入；任一步取消時區塊不變。
   */
  private async update(selection: boolean): Promise<void> {
    const r = this.pane.selectedBlock();
    if (!r) return;
    if (selection && !this.host.hasSelection()) return;
    const text = selection ? this.host.selectionText() : this.host.sheetText();
    if (!(await this.confirmOverwrite(r))) return;
    const props = await this.base.modal(async () => designBlockPropertiesDialog({ name: r.name, ...(await this.metaOf(r)) }, undefined, true));
    if (!props) return;
    const { name: _n, ...meta } = props;
    await this.overwrite(r, text, meta);
    if (selection) this.host.linkSelection(r.name, libIdOf(r));
  }

  /** Save to Linked Design Block：群組的成員寫回連結的區塊（同 PCB 的 rec-pcb42 savelinked，推定）。 */
  private async saveToLinked(g: SList): Promise<void> {
    const r = parseLibId(groupLibId(g));
    if (!r || !this.libs.info(r.lib)) return void (await this.base.modal(() => errorMessage(`Design block library '${r?.lib ?? ''}' not found.`)));
    const has = await this.libs.read(r.lib, r.name, DBLOCK_SCH_EXT).then(() => true, () => false);
    if (has && !(await this.confirmOverwrite(r))) return;
    await this.overwrite(r, this.host.groupText(g));
    this.base.setStatus(`已存回設計區塊 ${libIdOf(r)}`);
  }

  /** 原理圖版的覆蓋確認（rec-sdb2 upsheet-dlg；PCB 的是「already has a layout」）。 */
  private confirmOverwrite(r: BlockRef): Promise<boolean> {
    return this.base.modal(() => overwriteDialog(`Design block '${r.name}' already has a schematic.`, 'Overwrite existing schematic?')).then((ok) => ok === true);
  }

  /**
   * 放置區塊（右鍵 Place Design Block、雙擊、Shift+B、Place Linked Design Block）：複本跟著游標，點左鍵放下
   * （rec-sdb1 place）；勾了 Place as sheet 時改成畫一張引用區塊的圖紙；勾了 Place repeated copies 時放下後再來一份，
   * 直到按 Esc。放下的區塊加到 Recently Used 最前面。
   */
  async placeBlock(r: BlockRef): Promise<void> {
    if (this.placing) return;
    const text = await this.readBlock(r);
    if (text === undefined) return;
    const opts = { ...this.pane.options };
    const once = (): void => {
      this.placing = true;
      const done = (placed: boolean): void => {
        this.placing = false;
        if (!placed) return;
        this.addRecent(r);
        if (opts.repeat) once();
      };
      if (opts.sheet) this.host.placeSheet(text, r, opts, done);
      else this.host.place(text, r, opts, done);
    };
    once();
  }
}
