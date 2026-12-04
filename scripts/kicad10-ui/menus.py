#!/usr/bin/env python3
"""從 AT-SPI 讀出 KiCad 視窗的選單樹，輸出 Markdown。

用法（容器內）：
  menus.py list                       列出所有視窗標題
  menus.py open <視窗標題子字串> <選單路徑>  觸發選單項目，例如 "Schematic Editor" "Tools/Symbol Editor"
  menus.py dump <視窗標題子字串> <輸出檔>   把該視窗的選單列寫成 Markdown
"""
import re
import sys
import time

import pyatspi

KEYS = {
    'Page_Up': 'PgUp', 'Page_Down': 'PgDn', 'Delete': 'Del', 'BackSpace': 'Back', 'Insert': 'Ins', 'Return': 'Return',
    'grave': '`', 'asciitilde': '~', 'braceleft': '{', 'braceright': '}', 'backslash': '\\', 'apostrophe': "'",
    'less': '<', 'plus': '+', 'minus': '-', 'slash': '/', 'comma': ',', 'period': '.', 'space': 'Space', 'Escape': 'Esc',
}


def accel(kb):
    """'<Alt>f;<Alt>f;' 或 ';;<Primary><Shift>s' → 'Ctrl+Shift+S'（KiCad 寫法）；沒有時回傳 ''。"""
    parts = (kb or '').split(';')
    raw = parts[2] if len(parts) > 2 else ''
    if not raw:
        return ''
    mods = re.findall(r'<(\w+)>', raw)
    key = re.sub(r'<\w+>', '', raw)
    key = KEYS.get(key, key.upper() if len(key) == 1 else key)
    names = {'Primary': 'Ctrl', 'Control': 'Ctrl', 'Shift': 'Shift', 'Alt': 'Alt', 'Meta': 'Meta', 'Super': 'Super'}
    order = ['Ctrl', 'Alt', 'Shift', 'Meta', 'Super']
    ms = sorted({names.get(m, m) for m in mods}, key=lambda m: order.index(m) if m in order else 9)
    return '+'.join(ms + [key])


def frames():
    desk = pyatspi.Registry.getDesktop(0)
    for i in range(desk.childCount):
        app = desk.getChildAtIndex(i)
        if app is None:
            continue
        for j in range(app.childCount):
            f = app.getChildAtIndex(j)
            if f is not None and f.getRoleName() in ('frame', 'dialog'):
                yield f


def find_frame(title):
    for _ in range(60):
        for f in frames():
            if title in (f.name or ''):
                return f
        time.sleep(0.5)
    raise SystemExit(f'找不到視窗：{title}（現有：{[f.name for f in frames()]}）')


def find(node, pred, depth=0):
    if pred(node):
        return node
    if depth > 30:
        return None
    for i in range(node.childCount):
        c = node.getChildAtIndex(i)
        if c is not None:
            r = find(c, pred, depth + 1)
            if r is not None:
                return r
    return None


def menubar(frame):
    return find(frame, lambda n: n.getRoleName() == 'menu bar')


def label(n):
    return (n.name or '').replace('_', '')


def emit(node, depth, out):
    for i in range(node.childCount):
        c = node.getChildAtIndex(i)
        if c is None:
            continue
        role = c.getRoleName()
        pad = '  ' * depth
        if role == 'separator':
            out.append(f'{pad}- ---')
            continue
        st = c.getState()
        kb = ''
        try:
            a = c.queryAction()
            kb = accel(a.getKeyBinding(0)) if a.nActions else ''
        except NotImplementedError:
            pass
        flags = []
        if role in ('check menu item', 'radio menu item'):
            flags.append('☑' if st.contains(pyatspi.STATE_CHECKED) else '☐')
        text = label(c)
        line = f'{pad}- ' + (' '.join(flags) + ' ' if flags else '') + (f'**{text}**' if role == 'menu' else text)
        if kb:
            line += f' `{kb}`'
        if not st.contains(pyatspi.STATE_SENSITIVE):
            line += ' （停用）'
        out.append(line)
        if role == 'menu':
            emit(c, depth + 1, out)


def dump(title, path):
    # 選單列可能比視窗晚建立（例如符號編輯器先載入函式庫）
    for _ in range(60):
        f = find_frame(title)
        mb = menubar(f)
        if mb is not None and mb.childCount > 0:
            break
        time.sleep(0.5)
    else:
        raise SystemExit(f'{f.name}：沒有選單列')
    out = [f'# {f.name}', '', '> 由 `scripts/kicad10-ui/record.sh` 從 KiCad 10.0.8（英文介面、預設設定、剛開啟未載入文件）以 AT-SPI 自動產生，請勿手動編輯。', '> ☐／☑：勾選項目與預設狀態；（停用）：此狀態下不可用（多半是因為沒有開啟文件或沒有選取）；`鍵`：選單上顯示的快捷鍵。', '', '## 選單', '']
    emit(mb, 0, out)
    with open(path, 'w', encoding='utf-8') as fp:
        fp.write('\n'.join(out) + '\n')
    print(f'{path}: {len(out)} 行')


def open_item(title, path):
    f = find_frame(title)
    node = menubar(f)
    for name in path.split('/'):
        cur = node
        pred = lambda n, name=name: n is not cur and n.getRoleName() in ('menu', 'menu item', 'check menu item') and label(n).rstrip('.…') == name.rstrip('.…')
        node = find(node, pred)
        if node is None:
            raise SystemExit(f'找不到選單項目：{path}')
    node.queryAction().doAction(0)


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'list':
        for f in frames():
            print(f.getRoleName(), '|', f.name)
    elif cmd == 'dump':
        dump(sys.argv[2], sys.argv[3])
    elif cmd == 'open':
        open_item(sys.argv[2], sys.argv[3])
