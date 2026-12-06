// File › Schematic Setup…（KiCad 的 Schematic Setup）。左側樹與頁面名稱照 KiCad 10.0.8 的錄製（kicad10/dialogs/setup/，D12A-55）：
// General（Formatting、Annotation、Field Name Templates、BOM Presets）、Electrical Rules（Violation Severity、Pin Conflicts Map）、
// Project（Net Classes、Bus Alias Definitions、Text Variables）、Schematic Data（Embedded Files）。
// 目前做了 Text Variables 與 Embedded Files（只能看與刪、切換 Embed fonts）；其他頁在 Phase 13B 之前是停用的。
import { CheckCtrl, KiDialog, TableGrid, kdButton as button, hbox, hint, vbox } from '@webos/kicad-ui';

export interface SetupInput {
  textVars: ReadonlyMap<string, string>;
  /** 內嵌檔案：`[名稱, 引用]`。 */
  embedded: readonly (readonly [string, string])[];
  embedFonts: boolean;
}

export interface SetupResult {
  textVars: Map<string, string>;
  /** 要刪除的內嵌檔案名稱。 */
  removedFiles: string[];
  embedFonts: boolean;
}

const TREE: { group: string; pages: { title: string; key?: 'text' | 'embedded' }[] }[] = [
  { group: 'General', pages: [{ title: 'Formatting' }, { title: 'Annotation' }, { title: 'Field Name Templates' }, { title: 'BOM Presets' }] },
  { group: 'Electrical Rules', pages: [{ title: 'Violation Severity' }, { title: 'Pin Conflicts Map' }] },
  { group: 'Project', pages: [{ title: 'Net Classes' }, { title: 'Bus Alias Definitions' }, { title: 'Text Variables', key: 'text' }] },
  { group: 'Schematic Data', pages: [{ title: 'Embedded Files', key: 'embedded' }] },
];

/** 開啟對話框；Cancel 回傳 null。名稱重複時後面的取代前面的，空名稱丟掉。 */
export async function openSchematicSetup(inp: SetupInput, startAt: 'text' | 'embedded' = 'text'): Promise<SetupResult | null> {
  const d = new KiDialog({ title: 'Schematic Setup', className: 'sch-setup-dialog' });
  const vars = new TableGrid(
    d,
    [
      { title: 'Variable Name', width: '220px', kind: 'text' },
      { title: 'Text Substitution', width: '1fr', kind: 'text' },
    ],
    [...inp.textVars].map(([k, v]) => [k, v]),
    { buttons: ['add', 'delete'], newRow: () => ['', ''] },
  );
  const files = new TableGrid(
    d,
    [
      { title: 'Filename', width: '1fr', kind: 'fixed' },
      { title: 'Embedded Reference', width: '1fr', kind: 'fixed' },
    ],
    inp.embedded.map(([n, r]) => [n, r]),
    { buttons: ['delete'] },
  );
  const fonts = new CheckCtrl(d, 'Embed fonts', inp.embedFonts);
  const add = button('Add File…', () => undefined, 'KiCad 載入時會驗證內嵌檔案的 checksum，而它的演算法還沒有重現，所以不能新增');
  const exp = button('Export…', () => undefined, 'KiCad 壓縮過的內嵌資料還不能在瀏覽器解開');
  const pages = new Map<string, HTMLElement>();
  pages.set('text', vbox(vars.el));
  pages.set('embedded', vbox(files.el, hbox(add, fonts.el, exp)));
  const host = document.createElement('div');
  host.className = 'sch-setup-page';
  const tree = document.createElement('div');
  tree.className = 'sch-setup-tree';
  const items: HTMLButtonElement[] = [];
  const show = (key: string, btn: HTMLButtonElement): void => {
    host.replaceChildren(pages.get(key) ?? hint('這一頁還沒有實作（Phase 13B）。'));
    for (const i of items) i.classList.toggle('selected', i === btn);
  };
  for (const g of TREE) {
    const h = document.createElement('div');
    h.className = 'sch-setup-group';
    h.textContent = g.group;
    tree.append(h);
    for (const p of g.pages) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sch-setup-item';
      b.textContent = p.title;
      if (!p.key) b.title = '尚未實作（Phase 13B）';
      b.addEventListener('click', () => show(p.key ?? p.title, b));
      items.push(b);
      tree.append(b);
      if (p.key === startAt) queueMicrotask(() => show(p.key!, b));
    }
  }
  d.body.append(hbox(tree, host));
  if (!(await d.show())) return null;
  const out = new Map<string, string>();
  for (const [k, v] of vars.rows) if (k?.trim()) out.set(k.trim(), v ?? '');
  const kept = new Set(files.rows.map((r) => r[0]));
  return { textVars: out, removedFiles: inp.embedded.map(([n]) => n).filter((n) => !kept.has(n)), embedFonts: fonts.value === true };
}
