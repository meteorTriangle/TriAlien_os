// 解析 kicad10/*.md（scripts/kicad10-ui/record.sh 從 KiCad 10.0.8 讀出的選單樹）。純函式，無 DOM 依賴。

export type MenuEntry =
  | { type: 'item'; label: string; key: string; checkable: boolean }
  | { type: 'separator' }
  | { type: 'menu'; label: string; items: MenuEntry[] };

/** 選單路徑的正規化：去掉結尾的「...」「…」，用於對照動作。 */
export const normLabel = (s: string): string => s.replace(/(\.\.\.|…)$/, '').trim();

const LINE = /^( *)- (.*)$/;

/**
 * 解析「## 選單」段落的巢狀清單。每層兩個空白縮排；`**名稱**` 是子選單；`- ---` 是分隔線；
 * `☐`／`☑` 開頭是勾選項目；結尾的 `` `鍵` `` 是 KiCad 選單上顯示的快捷鍵；「（停用）」只是記錄當下的狀態，忽略。
 */
export function parseMenuMarkdown(md: string): MenuEntry[] {
  const start = md.indexOf('## 選單');
  if (start < 0) throw new Error('missing "## 選單" section');
  const root: MenuEntry[] = [];
  const stack: { depth: number; items: MenuEntry[] }[] = [{ depth: -1, items: root }];
  for (const raw of md.slice(start).split('\n').slice(1)) {
    if (raw.startsWith('## ')) break;
    const m = LINE.exec(raw);
    if (!m) continue;
    const depth = m[1].length / 2;
    if (!Number.isInteger(depth)) throw new Error(`bad indent: ${raw}`);
    while (stack[stack.length - 1].depth >= depth) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent.depth !== depth - 1) throw new Error(`bad nesting: ${raw}`);
    let text = m[2].replace(/ （停用）$/, '');
    if (text === '---') {
      parent.items.push({ type: 'separator' });
      continue;
    }
    const sub = /^\*\*(.+)\*\*$/.exec(text);
    if (sub) {
      const menu: MenuEntry = { type: 'menu', label: sub[1], items: [] };
      parent.items.push(menu);
      stack.push({ depth, items: menu.items });
      continue;
    }
    const checkable = /^[☐☑] /.test(text);
    if (checkable) text = text.slice(2);
    let key = '';
    const k = / `([^`]+)`$/.exec(text);
    if (k) {
      key = k[1];
      text = text.slice(0, k.index);
    }
    parent.items.push({ type: 'item', label: text, key, checkable });
  }
  return root;
}

/** 走訪所有項目，回傳「上層/子選單/項目」形式的路徑（已正規化）。 */
export function menuPaths(menus: MenuEntry[], prefix = ''): string[] {
  const out: string[] = [];
  for (const e of menus) {
    if (e.type === 'separator') continue;
    const p = prefix + normLabel(e.label);
    if (e.type === 'menu') out.push(...menuPaths(e.items, p + '/'));
    else out.push(p);
  }
  return out;
}
