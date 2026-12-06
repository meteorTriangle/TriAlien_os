// Schematic Setup 的 Text Variables 頁（專案的 `text_variables`，寫在 .kicad_pro）。
// 其他頁（General、Electrical Rules、Net Classes…）還沒有；這一頁的欄位名稱尚未錄製 KiCad 10.0.8（D12A-53）。
import { KiDialog, TableGrid, hint, vbox } from '@webos/kicad-ui';

/** 開啟對話框；回傳新的變數清單，Cancel 回傳 null。名稱重複時後面的取代前面的，空名稱丟掉。 */
export async function openTextVariables(vars: ReadonlyMap<string, string>): Promise<Map<string, string> | null> {
  const d = new KiDialog({ title: 'Schematic Setup', className: 'sch-setup-dialog' });
  const grid = new TableGrid(
    d,
    [
      { title: 'Name', width: '180px', kind: 'text' },
      { title: 'Text Variable', width: '1fr', kind: 'text' },
    ],
    [...vars].map(([k, v]) => [k, v]),
    { buttons: ['add', 'delete'], newRow: () => ['', ''] },
  );
  d.body.append(vbox(hint('Text variables can be used as ${NAME} in any text of this project.'), grid.el));
  if (!(await d.show())) return null;
  const out = new Map<string, string>();
  for (const [k, v] of grid.rows) if (k?.trim()) out.set(k.trim(), v ?? '');
  return out;
}
