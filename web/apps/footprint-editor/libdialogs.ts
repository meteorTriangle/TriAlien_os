// 封裝庫流程的對話框（D14-8，14-C），版面與文字取自 KiCad 10.0.8 的錄製（`dialogs/rec-fplib3.sh`）：
// Save Changes?（Discard Changes／Cancel／Save）、Save Footprint As（Name、庫清單、Filter、New Library…）、
// Confirmation（Cancel／Overwrite）、Error（OK）。
import { KiDialog } from '@webos/kicad-ui';
import { h } from '../../src/dom';

export type SaveChoice = 'discard' | 'cancel' | 'save';

/** 目前的封裝有未儲存的變更。 */
export async function saveChangesDialog(): Promise<SaveChoice> {
  let choice: SaveChoice = 'cancel';
  const d = new KiDialog({
    title: 'Save Changes?',
    ok: 'Save',
    cancel: 'Cancel',
    className: 'fp-msg-dialog',
    extraButtons: [
      {
        label: 'Discard Changes',
        onClick: (dd) => {
          choice = 'discard';
          dd.ok();
        },
      },
    ],
    onOk: () => {
      if (choice !== 'discard') choice = 'save';
    },
  });
  d.body.append(h('div', { class: 'fp-msg-title' }, 'The current footprint has been modified.  Save changes?'), h('div', { class: 'fp-msg-text' }, "If you don't save, all your changes will be permanently lost."));
  await d.show();
  return choice;
}

/** File › Revert：KiCad 的提示沒有標題，Revert 在左、Cancel 在右（錄製畫面）。 */
export async function revertDialog(name: string): Promise<boolean> {
  let revert = false;
  const d = new KiDialog({
    title: '',
    ok: false,
    cancel: 'Cancel',
    className: 'fp-msg-dialog',
    extraButtons: [
      {
        label: 'Revert',
        onClick: (dd) => {
          revert = true;
          dd.ok();
        },
      },
    ],
  });
  d.body.append(h('div', { class: 'fp-msg-title' }, `Revert '${name}' to last version saved?`), h('div', { class: 'fp-msg-text' }, 'Your current changes will be permanently lost.'));
  await d.show();
  return revert;
}

/** 錯誤訊息（只有 OK）。 */
export async function errorDialog(text: string, title = 'Error'): Promise<void> {
  const d = new KiDialog({ title, ok: 'OK', cancel: false, className: 'fp-msg-dialog' });
  d.body.append(h('div', { class: 'fp-msg-text' }, text));
  await d.show();
}

/** 資訊訊息（KiCad 的 DisplayInfoMessage：wxMessageDialog「Information」，延伸訊息在下面一行）。標題待錄製核對。 */
export async function infoDialog(text: string, details = '', title = 'Information'): Promise<void> {
  const d = new KiDialog({ title, ok: 'OK', cancel: false, className: 'fp-msg-dialog' });
  d.body.append(h('div', { class: 'fp-msg-title' }, text));
  if (details) d.body.append(h('div', { class: 'fp-msg-text' }, details));
  await d.show();
}

/** 確認（Cancel／確認鈕）；`warn` 時前面有警告圖示（Footprint X already exists in Y.）。 */
export async function confirmFpDialog(text: string, okLabel: string, title = 'Confirmation', warn = true, cancelLabel = 'Cancel'): Promise<boolean> {
  const d = new KiDialog({ title, ok: okLabel, cancel: cancelLabel, className: 'fp-msg-dialog' });
  d.body.append(h('div', { class: 'fp-msg-row' }, warn ? h('span', { class: 'fp-msg-warn' }, '⚠') : null, h('span', { class: 'fp-msg-text' }, text)));
  return d.show();
}

export interface SaveAsLib {
  name: string;
  descr: string;
}

export interface SaveAsOptions {
  title?: string;
  name: string;
  libs: () => readonly SaveAsLib[];
  /** 預先選取的庫。KiCad 10.0.8 錄製：從庫裡的封裝按 Save As 時清單沒有預選（要自己點一個庫）。 */
  current?: string;
  /** New Library…：成功建立回傳新庫的名稱（之後清單重新取得並選取它）。 */
  newLibrary: () => Promise<string | undefined>;
  /** 名稱欄輸入時套用的過濾（KiCad 在輸入時就擋掉不能用的字元，不會顯示）。 */
  clean?: (s: string) => string;
}

export interface SaveAsResult {
  name: string;
  lib: string;
}

/** Save Footprint As：Name、Save in library 清單（庫暱稱與說明）、Filter、New Library…；OK 回傳名稱與庫。 */
export async function saveAsDialog(o: SaveAsOptions): Promise<SaveAsResult | undefined> {
  let selected = o.current;
  const nameInput = h('input', { type: 'text', class: 'fp-saveas-name', value: o.name, spellcheck: false, 'aria-label': 'Name' }) as HTMLInputElement;
  const filter = h('input', { type: 'text', class: 'fp-saveas-filter', placeholder: 'Filter', spellcheck: false, 'aria-label': 'Filter' }) as HTMLInputElement;
  const list = h('div', { class: 'fp-saveas-list', role: 'listbox', tabindex: 0 });
  const paint = (): void => {
    const q = filter.value.trim().toLowerCase();
    list.replaceChildren(
      ...o
        .libs()
        .filter((l) => !q || l.name.toLowerCase().includes(q) || l.descr.toLowerCase().includes(q))
        .map((l) => {
          const row = h('div', { class: `fp-saveas-row${l.name === selected ? ' selected' : ''}`, role: 'option', 'data-lib': l.name }, h('span', {}, l.name), h('span', {}, l.descr));
          row.addEventListener('click', () => {
            selected = l.name;
            paint();
          });
          row.addEventListener('dblclick', () => dlg.ok());
          return row;
        }),
    );
    list.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  };
  filter.addEventListener('input', paint);
  if (o.clean) {
    const clean = o.clean;
    nameInput.addEventListener('input', () => {
      const v = nameInput.value;
      const c = clean(v);
      if (c === v) return;
      const at = nameInput.selectionStart ?? v.length;
      nameInput.value = c;
      const k = clean(v.slice(0, at)).length;
      nameInput.setSelectionRange(k, k);
    });
  }
  const newLib = h('button', { type: 'button', class: 'kd-btn' }, 'New Library…');
  const dlg = new KiDialog({
    title: o.title ?? 'Save Footprint As',
    ok: 'OK',
    cancel: 'Cancel',
    className: 'fp-saveas',
    footer: [newLib],
    onOk: () => {
      // KiCad 10.0.8 錄製：沒選庫就按 OK 跳出 Information「A library must be specified.」，對話框留著
      if (!selected || !o.libs().some((l) => l.name === selected)) {
        void errorDialog('A library must be specified.', 'Information');
        return false;
      }
      return nameInput.value.trim() !== '';
    },
  });
  newLib.addEventListener('click', () => {
    void o.newLibrary().then((n) => {
      if (n) {
        selected = n;
        filter.value = '';
        paint();
      }
    });
  });
  dlg.body.append(
    h('div', { class: 'fp-saveas-top' }, h('label', {}, 'Name:'), nameInput),
    h('div', { class: 'fp-saveas-cap' }, 'Save in library:'),
    list,
    filter,
  );
  dlg.initialFocus = nameInput;
  paint();
  const ok = await dlg.show();
  return ok && selected ? { name: nameInput.value.trim(), lib: selected } : undefined;
}
