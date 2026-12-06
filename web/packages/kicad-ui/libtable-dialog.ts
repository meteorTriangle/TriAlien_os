// 庫表管理對話框（KiCad 的 Preferences → Manage Symbol Libraries… 等）。版面照 KiCad 10.0.8 的錄製
// （kicad10/dialogs/libtable/，D12A-54）：Global Libraries／Project Specific Libraries 兩個分頁，
// 欄位 Enable、Show、Nickname、Library Path、Library Format、Options、Description；表格下方 + 加入既有庫 ↑ ↓ 🗑，
// 右側 Reset Libraries、Migrate Libraries；最下方 Available path substitutions。
import type { LibEntry } from '@webos/eda-core';
import { KiDialog, TableGrid, button as kdButton, hbox, label, notebook, staticBox, vbox } from './dialog';
import { el } from './popup';

export interface LibTableTab {
  title: string;
  entries: readonly LibEntry[];
  /** 這個分頁可以按 Reset Libraries（全域表；還原成安裝時的內容）。 */
  reset?: () => Promise<readonly LibEntry[] | null>;
}

export interface LibTableDialogOptions {
  title: string;
  tabs: readonly LibTableTab[];
  /** 路徑變數表（`${KIPRJMOD}` → 實際路徑）。 */
  substitutions: readonly (readonly [string, string])[];
  /** 「加入既有庫」：讓使用者選檔，回傳 VFS 路徑；null＝取消。沒給就停用該按鈕。 */
  pickLibrary?: () => Promise<string | null>;
  /** 預設的 Library Format。 */
  formats?: readonly string[];
  /** 從路徑推出暱稱；預設是去掉副檔名的檔名。 */
  nicknameOf?: (path: string) => string;
}

const toRow = (e: LibEntry): string[] => [e.disabled ? '' : 'true', e.hidden ? '' : 'true', e.name, e.uri, e.type, e.options, e.descr];
const fromRow = (r: readonly string[]): LibEntry => ({ disabled: r[0] !== 'true', hidden: r[1] !== 'true', name: (r[2] ?? '').trim(), uri: r[3] ?? '', type: r[4] || 'KiCad', options: r[5] ?? '', descr: r[6] ?? '' });

/** 驗證一張表：暱稱不可空白或重複，路徑不可空白。回傳錯誤訊息。 */
export function validateLibEntries(entries: readonly LibEntry[]): string | null {
  const seen = new Set<string>();
  for (const e of entries) {
    if (e.name === '') return 'A library entry has no nickname.';
    if (/[:\s]/.test(e.name)) return `Library nickname "${e.name}" must not contain ':' or spaces.`;
    if (seen.has(e.name)) return `Library nickname "${e.name}" is used more than once.`;
    seen.add(e.name);
    if (e.uri.trim() === '') return `Library "${e.name}" has no library path.`;
  }
  return null;
}

/** 開啟對話框；回傳每個分頁新的項目，Cancel 回傳 null。 */
export async function openLibTables(o: LibTableDialogOptions): Promise<LibEntry[][] | null> {
  const d = new KiDialog({ title: o.title, className: 'kd-libtable', onOk: () => validate() });
  const cols = [
    { title: 'Enable', width: '52px', kind: 'check' as const },
    { title: 'Show', width: '44px', kind: 'check' as const },
    { title: 'Nickname', width: '150px', kind: 'text' as const },
    { title: 'Library Path', width: '1fr', kind: 'text' as const },
    { title: 'Library Format', width: '110px', kind: 'choice' as const, choices: o.formats ?? ['KiCad', 'Legacy', 'Table'] },
    { title: 'Options', width: '110px', kind: 'text' as const },
    { title: 'Description', width: '160px', kind: 'text' as const },
  ];
  const grids = o.tabs.map((t) => new TableGrid(d, cols, t.entries.map(toRow), { buttons: ['add', 'up', 'down', 'delete'], newRow: () => ['true', 'true', '', '', o.formats?.[0] ?? 'KiCad', '', ''] }));
  const validate = (): boolean => {
    for (let i = 0; i < grids.length; i++) {
      const err = validateLibEntries(grids[i]!.rows.map(fromRow));
      if (err) {
        status.textContent = `${o.tabs[i]!.title}: ${err}`;
        status.hidden = false;
        return false;
      }
    }
    return true;
  };
  const status = el('div', 'kd-lt-error');
  status.hidden = true;
  const pages = o.tabs.map((t, i) => {
    const add = kdButton('Add Existing…', () => {
      void o.pickLibrary?.().then((p) => {
        if (!p) return;
        const nick = (o.nicknameOf ?? ((x: string) => x.slice(x.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '')))(p);
        grids[i]!.setRows([...grids[i]!.rows, ['true', 'true', nick, p, o.formats?.[0] ?? 'KiCad', '', '']]);
      });
    }, o.pickLibrary ? undefined : 'No file browser available');
    const reset = kdButton('Reset Libraries', () => {
      void t.reset?.().then((rows) => rows && grids[i]!.setRows(rows.map(toRow)));
    }, t.reset ? undefined : 'Only the global table can be reset');
    const migrate = kdButton('Migrate Libraries', () => undefined, 'Legacy library migration is not supported');
    return { title: t.title, el: vbox(grids[i]!.el, hbox(add, el('span', 'kd-spacer'), reset, migrate)) };
  });
  const subs = el('div', 'kd-lt-subs');
  for (const [k, v] of o.substitutions) subs.append(el('span', 'kd-lt-key', `\${${k}}`), el('span', 'kd-lt-val', v));
  d.body.append(vbox(notebook(pages), status, label('Available path substitutions:'), staticBox('', subs)));
  if (!(await d.show())) return null;
  return grids.map((g) => g.rows.map(fromRow));
}
