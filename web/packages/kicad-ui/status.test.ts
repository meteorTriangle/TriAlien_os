// docs/KICAD10_STATUS.md（PARITY §5）：§2「選單項目」由這裡依 kicad10/ 的選單記錄、各編輯器的「選單路徑 → 動作」對照與
// App 實作的動作產生；測試確認文件與產生結果一致，且 §1 的人工表格格式正確。
// 更新文件：UPDATE_KICAD10_STATUS=1 npx vitest run packages/kicad-ui/status.test.ts
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EESCHEMA_MENU_ACTIONS,
  EESCHEMA_MENUS,
  FIXED_KEYS,
  FPEDIT_MENU_ACTIONS,
  FPEDIT_MENUS,
  HOTKEY_DIALOG_ACTIONS,
  KICAD_MENU_ACTIONS,
  KICAD_MENUS,
  KICAD10_HOTKEYS,
  PCBNEW_MENU_ACTIONS,
  PCBNEW_MENUS,
  PCB_CONTEXT_ACTIONS,
  PCB_CONTEXT_DYNAMIC,
  PCB_CONTEXT_MENUS,
  SCH_CONTEXT_ACTIONS,
  SCH_CONTEXT_DYNAMIC,
  SCH_CONTEXT_MENUS,
  SYMEDIT_MENU_ACTIONS,
  SYMEDIT_MENUS,
  normLabel,
  parseHotkeys,
  parseMenuMarkdown,
  type MenuEntry,
} from './index';

const root = new URL('../../../', import.meta.url);
const kicad10 = new URL('./kicad10/', import.meta.url);
const DOC = new URL('docs/KICAD10_STATUS.md', root);
const BEGIN = '<!-- BEGIN GENERATED（web/packages/kicad-ui/status.test.ts，請勿手動編輯） -->';
const END = '<!-- END GENERATED -->';
const SYMBOLS = ['✅', '🔶', '❌', '🚫'];

const KNOWN = new Set([...parseHotkeys(KICAD10_HOTKEYS).map((h) => h.id), ...Object.keys(FIXED_KEYS)]);

/**
 * App 實作的動作：App 以 `a(id, …)`／`actions.implement(id, …)` 接上動作，動作名稱都以字面字串出現在 App 的原始碼
 * （含 TOOLS 之類的清單），所以取原始碼中出現、且是真實 KiCad 動作名稱的字串。
 */
function implementedIn(app: string): Set<string> {
  const dir = new URL(`web/apps/${app}/`, root);
  const ids = new Set<string>();
  const scan = (src: string): void => {
    for (const m of src.matchAll(/'((?:eeschema|common|pcbnew|3DViewer)\.[A-Za-z0-9_.]+)'/g)) if (KNOWN.has(m[1])) ids.add(m[1]);
  };
  const shared = new Set<string>();
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && !x.endsWith('.test.ts'))) {
    const src = readFileSync(new URL(f, dir), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    scan(src);
    // kicad-ui 提供的共用實作（Preferences、List Hotkeys）
    if (/\bimplementHotkeyDialogs\(/.test(src)) for (const id of HOTKEY_DIALOG_ACTIONS) ids.add(id);
    // apps/shared 裡共用的實作（設計區塊的 Manage Design Block Libraries、Configure Paths，D15-32）
    for (const m of src.matchAll(/from '\.\.\/shared\/([\w-]+)'/g)) shared.add(m[1]!);
  }
  for (const m of shared) scan(readFileSync(new URL(`web/apps/shared/${m}.ts`, root), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  return ids;
}

interface Row {
  /** 顯示用路徑（KiCad 原文，以 › 分隔）。 */
  label: string;
  /** 正規化路徑（對照動作用）。 */
  path: string;
  key: string;
  kinds?: number;
}

function rowsOf(menus: MenuEntry[], prefix: { label: string; path: string } = { label: '', path: '' }): Row[] {
  const out: Row[] = [];
  for (const e of menus) {
    if (e.type === 'separator') continue;
    const label = prefix.label + e.label;
    const path = prefix.path + normLabel(e.label);
    if (e.type === 'menu') out.push(...rowsOf(e.items, { label: `${label} › `, path: `${path}/` }));
    else out.push({ label, path, key: e.key });
  }
  return out;
}

interface Win {
  file: string;
  title: string;
  phase: string;
  rows: Row[];
  /** 已遷移到 KiCad 框架的編輯器：選單路徑 → 動作、App 實作的動作、App 依狀態產生的子選單。 */
  app?: { name: string; map: Readonly<Record<string, string>>; implemented: Set<string>; dynamic?: readonly string[] };
}

const recorded = (file: string) => rowsOf(parseMenuMarkdown(readFileSync(new URL(`${file}.md`, kicad10), 'utf8')));

/** 右鍵選單：各種物件的聯集（依第一次出現的順序），並記錄出現在幾種物件中。 */
function contextRows(all: Readonly<Record<string, MenuEntry[]>>): Row[] {
  const by = new Map<string, Row>();
  for (const menus of Object.values(all))
    for (const r of rowsOf(menus)) {
      const e = by.get(r.path);
      if (e) e.kinds = (e.kinds ?? 1) + 1;
      else by.set(r.path, { ...r, kinds: 1 });
    }
  return [...by.values()];
}

function windows(): Win[] {
  const pm = implementedIn('kicad-project');
  const sch = implementedIn('schematic');
  const sym = implementedIn('symbol-editor');
  const fp = implementedIn('footprint-editor');
  const pcb = implementedIn('pcb-editor');
  return [
    { file: 'project-manager', title: '專案管理器', phase: '12A', rows: rowsOf(KICAD_MENUS), app: { name: 'kicad-project', map: KICAD_MENU_ACTIONS, implemented: pm, dynamic: ['File/Open Recent', 'File/Open Demo Project', 'File/Close Project', 'File/Archive Project', 'File/Unarchive Project', 'Tools/Schematic Editor', 'Tools/PCB Editor', 'Tools/Edit Local File'] } },
    { file: 'schematic-editor', title: '原理圖編輯器', phase: '13B', rows: rowsOf(EESCHEMA_MENUS), app: { name: 'schematic', map: EESCHEMA_MENU_ACTIONS, implemented: sch } },
    { file: 'schematic-context-*', title: '原理圖右鍵選單（14 種物件的聯集）', phase: '13B', rows: contextRows(SCH_CONTEXT_MENUS), app: { name: 'schematic', map: SCH_CONTEXT_ACTIONS, implemented: sch, dynamic: SCH_CONTEXT_DYNAMIC } },
    { file: 'symbol-editor', title: '符號編輯器', phase: '13B', rows: rowsOf(SYMEDIT_MENUS), app: { name: 'symbol-editor', map: SYMEDIT_MENU_ACTIONS, implemented: sym } },
    { file: 'symbol-library-browser', title: '符號瀏覽器', phase: '13B', rows: recorded('symbol-library-browser') },
    { file: 'simulator', title: '模擬器', phase: '13C', rows: recorded('simulator') },
    { file: 'footprint-editor', title: '封裝編輯器', phase: '14', rows: rowsOf(FPEDIT_MENUS), app: { name: 'footprint-editor', map: FPEDIT_MENU_ACTIONS, implemented: fp } },
    { file: 'footprint-library-browser', title: '封裝瀏覽器', phase: '14', rows: recorded('footprint-library-browser') },
    { file: '3d-viewer', title: '3D 檢視器', phase: '14、18', rows: recorded('3d-viewer') },
    { file: 'pcb-editor', title: 'PCB 編輯器', phase: '15、16', rows: rowsOf(PCBNEW_MENUS), app: { name: 'pcb-editor', map: PCBNEW_MENU_ACTIONS, implemented: pcb } },
    { file: 'pcbnew-context-*', title: 'PCB 編輯器右鍵選單（13 種選取的聯集）', phase: '15', rows: contextRows(PCB_CONTEXT_MENUS), app: { name: 'pcb-editor', map: PCB_CONTEXT_ACTIONS, implemented: pcb, dynamic: PCB_CONTEXT_DYNAMIC } },
    { file: 'gerber-viewer', title: 'Gerber 檢視器', phase: '18', rows: recorded('gerber-viewer') },
    { file: 'drawing-sheet-editor', title: '圖框編輯器', phase: '18A', rows: recorded('drawing-sheet-editor') },
    { file: 'image-converter', title: '圖片轉換器', phase: '18A', rows: recorded('image-converter') },
    { file: 'pcb-calculator', title: 'PCB 計算機', phase: '18A', rows: recorded('pcb-calculator') },
  ];
}

const cell = (s: string) => s.replace(/\|/g, '\\|');
const keyCell = (k: string) => (k === '' ? '' : k.includes('`') ? `\`\` ${k} \`\`` : `\`${k}\``);

function status(w: Win, r: Row): { mark: string; id: string; note: string } {
  if (!w.app) return { mark: '❌', id: '', note: '' };
  if (w.app.dynamic?.some((d) => r.path === d || r.path.startsWith(`${d}/`))) return { mark: '🔶', id: '', note: '依目前狀態產生' };
  const id = w.app.map[r.path] ?? '';
  if (!id) return { mark: '❌', id: '', note: '尚未對應動作' };
  if (!w.app.implemented.has(id)) return { mark: '❌', id, note: '尚未實作' };
  return { mark: '🔶', id, note: '' };
}

function generate(): string {
  const ws = windows();
  const out: string[] = [BEGIN, ''];
  out.push('| 視窗 | Phase | 選單項目 | 🔶 已接上 | ❌ |', '|---|---|---|---|---|');
  const sections: string[] = [];
  ws.forEach((w, i) => {
    const rows = w.rows.map((r) => ({ r, s: status(w, r) }));
    const done = rows.filter((x) => x.s.mark === '🔶').length;
    out.push(`| 2.${i + 1} ${w.title} | ${w.phase} | ${rows.length} | ${done} | ${rows.length - done} |`);
    sections.push('', `### 2.${i + 1} ${w.title}`, '');
    sections.push(`Phase ${w.phase}；記錄：\`kicad10/${w.file}.md\`。${w.app ? `已遷移到 KiCad 框架（\`apps/${w.app.name}\`）。` : '尚未有使用 KiCad 框架的 App，全部 ❌。'}`, '');
    sections.push(w.app ? '| 選單項目 | 鍵 | 狀態 | 動作名稱 | 備註 |' : '| 選單項目 | 鍵 | 狀態 |', w.app ? '|---|---|---|---|---|' : '|---|---|---|');
    for (const { r, s } of rows) {
      const note = [s.note, r.kinds && r.kinds > 1 ? `${r.kinds} 種物件` : r.kinds ? '1 種物件' : ''].filter(Boolean).join('；');
      sections.push(w.app ? `| ${cell(r.label)} | ${keyCell(r.key)} | ${s.mark} | ${s.id ? `\`${s.id}\`` : ''} | ${note} |` : `| ${cell(r.label)} | ${keyCell(r.key)} | ${s.mark} |`);
    }
  });
  out.push(...sections, '', END);
  return out.join('\n');
}

describe('docs/KICAD10_STATUS.md (PARITY §5)', () => {
  const doc = readFileSync(DOC, 'utf8');

  it('§2 (menu items) matches what the recordings, menu maps and apps generate', () => {
    const expected = generate();
    const start = doc.indexOf(BEGIN);
    const end = doc.indexOf(END);
    expect(start, 'generated markers').toBeGreaterThan(0);
    const actual = doc.slice(start, end + END.length);
    if (process.env.UPDATE_KICAD10_STATUS && actual !== expected) writeFileSync(DOC, doc.slice(0, start) + expected + doc.slice(end + END.length));
    else expect(actual, '執行 UPDATE_KICAD10_STATUS=1 npx vitest run packages/kicad-ui/status.test.ts 更新').toBe(expected);
  });

  it('every recorded window is tracked', () => {
    const files = readdirSync(kicad10).filter((f) => f.endsWith('.md') && f !== 'README.md' && f !== 'hotkeys-context.md' && !f.startsWith('schematic-context-') && !f.startsWith('pcbnew-context-')).map((f) => f.replace(/\.md$/, ''));
    expect(windows().map((w) => w.file).filter((f) => !f.includes('*')).sort()).toEqual(files.sort());
  });

  it('only real KiCad actions are counted as implemented', () => {
    // 抽樣確認擷取結果：工具迴圈、子選單對照表、固定鍵都有算到；註解與前綴字串不算
    const sch = implementedIn('schematic');
    for (const id of ['eeschema.InteractiveDrawingLineWireBus.drawWires', 'common.Control.mils', 'eeschema.EditorControl.setDNP', 'eeschema.AlignToGrid', 'common.Control.close']) expect(sch.has(id), id).toBe(true);
    expect([...sch].every((id) => KNOWN.has(id))).toBe(true);
    expect(implementedIn('symbol-editor').has('eeschema.SymbolDrawing.placeSymbolPin')).toBe(true);
  });

  it('§1 (features) rows are well-formed', () => {
    const body = doc.slice(0, doc.indexOf(BEGIN));
    const rows = body.split('\n').filter((l) => /^\| /.test(l) && !/^\| 功能 \|/.test(l) && !/^\|---/.test(l) && !/^\| 狀態 \|/.test(l));
    expect(rows.length).toBeGreaterThan(80);
    for (const l of rows) {
      const c = l.slice(2, -2).split(' | ');
      expect(c.length, l).toBe(5);
      expect(c[1], l).toMatch(/^\d+[A-C]?(、\d+[A-C]?)*$/);
      expect(SYMBOLS, l).toContain(c[2]);
    }
  });
});
