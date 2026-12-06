// KiCad 的訊息面板（狀態列上方）：選取一個物件時列出它的主要資料，每欄上面是名稱、下面是值。
import { el } from './popup';

export type MessageField = readonly [title: string, value: string];

export class MessagePanel {
  readonly el = el('div', 'kui-msgpanel');

  set(fields: readonly MessageField[]): void {
    this.el.replaceChildren(
      ...fields.map(([title, value]) => {
        const col = el('div', 'kui-msgpanel-field');
        col.append(el('div', '', title), el('div', '', value));
        col.title = `${title} ${value}`.trim();
        return col;
      }),
    );
  }
}
