// 以 KiCad 10.0.8 實際寫出的預設快捷鍵檔（web/packages/kicad-ui/kicad10/default.hotkeys）與手冊對照表（docs/KICAD10_HOTKEYS.md）驗證 Shortcuts。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BROWSER_RESERVED, Shortcuts, type KeyEventLike } from './index';

const doc = (name: string) => readFileSync(new URL(`../../../docs/${name}`, import.meta.url), 'utf8');
const hotkeysFile = readFileSync(new URL('../kicad-ui/kicad10/default.hotkeys', import.meta.url), 'utf8');
// 同一個 KiCad 事先放入自訂值（scripts/kicad10-ui/custom-seed.hotkeys）後，按偏好設定的 OK 寫出的檔案
const customFile = readFileSync(new URL('../kicad-ui/kicad10/custom.hotkeys', import.meta.url), 'utf8');
const rows = hotkeysFile
  .split('\n')
  .filter(Boolean)
  .map((l) => l.split('\t') as [string, string, string]);

const load = () => {
  const sc = new Shortcuts({ platform: 'other', ctrlIsMod: true, reserved: BROWSER_RESERVED });
  for (const [id, combo, combo2] of rows) sc.register({ id, combo, combo2, scope: id.split('.')[0] });
  return sc;
};

const ev = (key: string, code: string, mods: Partial<KeyEventLike> = {}): KeyEventLike => ({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, preventDefault() {}, ...mods });

/** docs/KICAD10_HOTKEYS.md 的表格列：[動作名稱, 預設鍵, 範圍, 瀏覽器欄]。 */
const docRows = doc('KICAD10_HOTKEYS.md')
  .split('\n')
  .filter((l) => /^\| .+ \| `/.test(l))
  .map((l) => {
    const cells = l.slice(2, -2).split(' | ');
    const key = cells[1].replace(/^``\s(.*)\s``$/, '$1').replace(/^`(.*)`$/, '$1').replace('\\|', '|');
    return [cells[0], key, cells[2], cells[3] ?? ''] as const;
  });

describe('KiCad 10 default hotkeys', () => {
  it('registers every action from KiCad and every default key parses', () => {
    const sc = load();
    expect(rows.length).toBe(864);
    expect(sc.ids().length).toBe(864);
  });

  it('export reproduces the user.hotkeys file written by KiCad 10.0.8 byte for byte', () => {
    expect(load().exportHotkeys()).toBe(hotkeysFile);
  });

  it('importing KiCad\'s own defaults changes nothing; customised values round-trip', () => {
    const sc = load();
    expect(sc.importHotkeys(hotkeysFile)).toEqual({ applied: 864, unknown: [], invalid: [] });
    expect(sc.exportHotkeys()).toBe(hotkeysFile);
    const custom = hotkeysFile.replace('eeschema.InteractiveDrawingLineWireBus.drawWires\tW\t', 'eeschema.InteractiveDrawingLineWireBus.drawWires\tCtrl+Alt+Q\tShift+W');
    sc.importHotkeys(custom);
    expect(sc.binding('eeschema.InteractiveDrawingLineWireBus.drawWires', 1)).toBe('Shift+W');
    expect(sc.exportHotkeys()).toBe(custom);
  });

  it('a user.hotkeys customised and written by KiCad 10.0.8 itself imports, dispatches and exports byte for byte', () => {
    const sc = load();
    expect(sc.importHotkeys(customFile)).toEqual({ applied: 864, unknown: [], invalid: [] });
    expect(sc.exportHotkeys()).toBe(customFile);
    // 兩組鍵、解除綁定、Shift 加符號鍵、別名鍵名（PgDn、Ins、Tab）
    expect(sc.binding('eeschema.InteractiveDrawingLineWireBus.drawWires', 0)).toBe('Ctrl+Alt+Q');
    expect(sc.binding('eeschema.InteractiveDrawingLineWireBus.drawWires', 1)).toBe('Shift+W');
    expect(sc.binding('pcbnew.InteractiveRouter.SingleTrack')).toBe('');
    const hit: string[] = [];
    for (const id of sc.ids()) sc.setHandler(id, () => void hit.push(id));
    sc.setScopes(['eeschema', 'common']);
    for (const e of [ev('q', 'KeyQ', { ctrlKey: true, altKey: true }), ev('W', 'KeyW', { shiftKey: true }), ev('PageDown', 'PageDown', { altKey: true }), ev('r', 'KeyR', { altKey: true }), ev('F12', 'F12'), ev('Insert', 'Insert', { ctrlKey: true, shiftKey: true }), ev('F11', 'F11', { shiftKey: true })])
      expect(sc.handleKeydown(e), e.key).toBe(true);
    // 原本的 W、J 不再觸發；R 回到 KiCad 的下一個綁定（模擬器的 Run Simulation 也在 eeschema 範圍）
    expect(sc.handleKeydown(ev('w', 'KeyW'))).toBe(false);
    expect(sc.handleKeydown(ev('j', 'KeyJ'))).toBe(false);
    sc.setScopes(['pcbnew', 'common']);
    // 美式鍵盤的 Ctrl+Shift+= 產生 '+'，與 Ctrl++（Switch Track to Next Layer）是同一個按鍵：以產生的字元優先；Ctrl+= 則沒有綁定
    expect(sc.handleKeydown(ev('+', 'Equal', { ctrlKey: true, shiftKey: true }))).toBe(true);
    expect(sc.conflictsFor('Ctrl+Shift+=')).toEqual(['pcbnew.Control.layerNext']);
    sc.setScopes(['3DViewer', 'common']);
    expect(sc.handleKeydown(ev('Tab', 'Tab', { shiftKey: true }))).toBe(true);
    expect(hit).toEqual([
      'eeschema.InteractiveDrawingLineWireBus.drawWires', 'eeschema.InteractiveDrawingLineWireBus.drawWires', 'eeschema.InteractiveDrawing.placeJunction', 'eeschema.InteractiveEdit.rotateCCW',
      'common.Control.save', 'common.Interactive.duplicate', 'common.Control.zoomRedraw', 'pcbnew.Control.changeTrackLayerNext', '3DViewer.Control.viewTop',
    ]);
    // 匯入 KiCad 的預設檔＝全部還原
    sc.importHotkeys(hotkeysFile);
    expect(sc.exportHotkeys()).toBe(hotkeysFile);
  });

  it('every key in the manual table exists among KiCad\'s defaults', () => {
    const keys = new Set(rows.flatMap(([, a, b]) => [a, b]));
    expect(docRows.length).toBe(239);
    // Close／Quit 是 KiCad 的標準選單項目，不是工具動作，不會出現在 user.hotkeys（框架要另外登錄）
    for (const [name, key] of docRows) if (!['Close', 'Quit'].includes(name)) expect(keys.has(key), `${name}: ${key}`).toBe(true);
  });

  it('keys marked 保留 in the table are exactly the reserved ones and all get an alternate', () => {
    const sc = load();
    const reserved = new Set(BROWSER_RESERVED);
    for (const [name, key, , browser] of docRows) expect(browser.includes('保留'), `${name}: ${key}`).toBe(reserved.has(key));
    for (const [id, combo] of rows) {
      if (!reserved.has(combo)) continue;
      const alt = sc.autoAlternate(id);
      expect(alt, id).toBeTruthy();
      expect(BROWSER_RESERVED).not.toContain(alt);
    }
    expect(sc.autoAlternate('pcbnew.Array.createArray')).toBe('Ctrl+Alt+T');
    // Ctrl+Alt+W 已被「Track Corner Mode 90」占用，所以 Ctrl+W 退到 Alt+Shift+W
    expect(sc.autoAlternate('pcbnew.InteractiveRouter.SwitchRounding45')).toBe('Alt+Shift+W');
    expect(sc.displayAll('pcbnew.Array.createArray')).toEqual(['Ctrl+T', 'Ctrl+Alt+T']);
    sc.setKeyboardLocked(true);
    expect(sc.autoAlternate('pcbnew.Array.createArray')).toBeNull();
  });

  it('dispatches by scope priority and handles shifted symbol keys like KiCad', () => {
    const sc = load();
    const hit: string[] = [];
    for (const id of ['pcbnew.Control.layerAlphaDec', 'pcbnew.Control.layerNext', 'pcbnew.EditorControl.viaSizeDec', 'eeschema.InteractiveDrawing.placeGlobalLabel', 'common.Interactive.search'])
      if (sc.def(id)) sc.setHandler(id, () => void hit.push(id));
    sc.setScopes(['pcbnew', 'common']);
    expect(sc.handleKeydown(ev('{', 'BracketLeft', { shiftKey: true }))).toBe(true); // Shift+[ 產生 '{'
    expect(sc.handleKeydown(ev('+', 'Equal', { shiftKey: true }))).toBe(true); // Shift+= 產生 '+'
    expect(sc.handleKeydown(ev('\\', 'Backslash'))).toBe(true);
    // 原理圖範圍未啟用：Ctrl+L 不觸發原理圖的全域標籤
    expect(sc.handleKeydown(ev('l', 'KeyL', { ctrlKey: true }))).toBe(false);
    expect(hit).toEqual(['pcbnew.Control.layerAlphaDec', 'pcbnew.Control.layerNext', 'pcbnew.EditorControl.viaSizeDec']);
    sc.setScopes(['eeschema', 'common']);
    expect(sc.handleKeydown(ev('l', 'KeyL', { ctrlKey: true }))).toBe(true);
    expect(hit.at(-1)).toBe('eeschema.InteractiveDrawing.placeGlobalLabel');
  });
});
