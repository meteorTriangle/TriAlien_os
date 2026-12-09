#!/usr/bin/env python3
"""從 AT-SPI 讀出 KiCad 視窗的選單樹，輸出 Markdown。

用法（容器內）：
  menus.py list                       列出所有視窗標題
  menus.py open <視窗標題子字串> <選單路徑>  觸發選單項目，例如 "Schematic Editor" "Tools/Symbol Editor"
  menus.py dump <視窗標題子字串> <輸出檔>   把該視窗的選單列寫成 Markdown
  menus.py popup <標題> <輸出檔>         把目前開著的右鍵（情境）選單寫成 Markdown
  menus.py canvas <視窗標題子字串>          印出繪圖畫布的範圍「x y 寬 高」（螢幕座標）
  menus.py tree <視窗標題子字串> [輸出檔]     把視窗（對話框）的所有控制項寫成一行一個：種類、名稱、值、狀態、位置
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
            if f is not None and f.getRoleName() in ('frame', 'dialog', 'file chooser', 'alert'):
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


def popup_menu():
    """目前顯示中的彈出選單（GTK 的彈出選單是應用程式底下的 window → menu）。"""
    desk = pyatspi.Registry.getDesktop(0)
    for i in range(desk.childCount):
        app = desk.getChildAtIndex(i)
        if app is None:
            continue
        for j in range(app.childCount):
            w = app.getChildAtIndex(j)
            if w is None or w.getRoleName() != 'window' or not w.getState().contains(pyatspi.STATE_SHOWING):
                continue
            for k in range(w.childCount):
                m = w.getChildAtIndex(k)
                if m is not None and m.getRoleName() == 'menu' and m.childCount > 0:
                    return m
    return None


CTX_NOTE = '在只含該物件的小原理圖（scripts/kicad10-ui/ctxdemo.py）中對物件按右鍵時的情境選單。'


def dump_popup(title, path, note=CTX_NOTE):
    for _ in range(20):
        m = popup_menu()
        if m is not None:
            break
        time.sleep(0.5)
    else:
        raise SystemExit(f'{title}：沒有開著的右鍵選單')
    out = [f'# {title}', '', '> 由 `scripts/kicad10-ui/record.sh` 從 KiCad 10.0.8（英文介面、預設設定）以 AT-SPI 自動產生，請勿手動編輯：' + note, '> ☐／☑：勾選項目與當時狀態；（停用）：當時不可用；`鍵`：選單上顯示的快捷鍵。', '', '## 選單', '']
    emit(m, 0, out)
    with open(path, 'w', encoding='utf-8') as fp:
        fp.write('\n'.join(out) + '\n')
    print(f'{path}: {len(out)} 行')


def popup_do(path):
    """目前開著的右鍵選單裡依「選單/子選單/項目」的名稱找到項目並執行（用來錄製選單動作的結果）。"""
    node = popup_menu()
    if node is None:
        raise SystemExit('沒有開著的右鍵選單')
    # 名稱本身含 / 的子選單（PCB 的 Align/Distribute）：路徑改用 " > " 分隔
    for name in (path.split(' > ') if ' > ' in path else path.split('/')):
        cur = node
        pred = lambda n, name=name, cur=cur: n is not cur and n.getRoleName() in ('menu', 'menu item', 'check menu item') and label(n).rstrip('.…') == name.rstrip('.…')
        node = find(node, pred)
        if node is None:
            raise SystemExit(f'找不到選單項目：{path}')
    node.queryAction().doAction(0)


def canvas(title):
    """編輯器的繪圖畫布：視窗中面積最大的 scroll pane。"""
    best = None

    def walk(n, d):
        nonlocal best
        if d > 12:
            return
        if n.getRoleName() == 'scroll pane':
            e = n.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            if best is None or e.width * e.height > best[2] * best[3]:
                best = (e.x, e.y, e.width, e.height)
        for i in range(n.childCount):
            c = n.getChildAtIndex(i)
            if c is not None and c.getRoleName() != 'menu bar':
                walk(c, d + 1)

    walk(find_frame(title), 0)
    if best is None:
        raise SystemExit(f'{title}：找不到畫布')
    print(*best)


def widget_line(n, depth, origin):
    role = n.getRoleName()
    st = n.getState()
    text = ''
    try:
        t = n.queryText()
        text = t.getText(0, t.characterCount)
    except NotImplementedError:
        pass
    value = ''
    try:
        v = n.queryValue()
        value = f'{v.currentValue:g}'
    except NotImplementedError:
        pass
    flags = []
    for name, s_ in (('checked', pyatspi.STATE_CHECKED), ('focused', pyatspi.STATE_FOCUSED), ('editable', pyatspi.STATE_EDITABLE), ('selected', pyatspi.STATE_SELECTED)):
        if st.contains(s_):
            flags.append(name)
    if not st.contains(pyatspi.STATE_SENSITIVE):
        flags.append('disabled')
    if not st.contains(pyatspi.STATE_SHOWING):
        flags.append('hidden')
    try:
        e = n.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
        box = f'@{e.x - origin[0]},{e.y - origin[1]} {e.width}x{e.height}'
    except NotImplementedError:
        box = ''
    parts = [role]
    if n.name:
        parts.append(repr(n.name))
    if text and text != n.name:
        parts.append('text=' + repr(text))
    if value:
        parts.append('value=' + value)
    if flags:
        parts.append('[' + ','.join(flags) + ']')
    if box:
        parts.append(box)
    return '  ' * depth + ' '.join(parts)


def tree(title, path=None):
    f = find_frame(title)
    e = f.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    out = [f'# {f.getRoleName()} {f.name!r} {e.width}x{e.height} @{e.x},{e.y}']

    def walk(n, d):
        if d > 40:
            return
        for i in range(n.childCount):
            c = n.getChildAtIndex(i)
            if c is None:
                continue
            out.append(widget_line(c, d, (e.x, e.y)))
            if c.getRoleName() not in ('menu bar',):
                walk(c, d + 1)

    walk(f, 0)
    if path:
        with open(path, 'w', encoding='utf-8') as fp:
            fp.write('\n'.join(out) + '\n')
        print(f'{path}: {len(out)} 行')
    else:
        print('\n'.join(out))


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


def press(title, name):
    """按下視窗 title 裡名稱為 name 的按鈕（AT-SPI doAction，不用座標）。"""
    f = find_frame(title)
    node = find(f, lambda n: n.getRoleName() in ('push button', 'button', 'toggle button', 'check box', 'radio button') and label(n) == name)
    if node is None:
        raise SystemExit(f'找不到按鈕：{name}')
    node.queryAction().doAction(0)


def _labelled(f, lab, roles):
    """標籤 lab 之後（同一個父節點內）第一個角色在 roles 裡的控制項。"""
    lnode = find(f, lambda n: n.getRoleName() == 'label' and (n.name or '').strip() == lab)
    if lnode is None:
        raise SystemExit(f'找不到標籤：{lab}')
    par = lnode.parent
    idx = lnode.getIndexInParent()
    for i in range(idx + 1, par.childCount):
        c = par.getChildAtIndex(i)
        if c is not None and c.getRoleName() in roles:
            return c
    raise SystemExit(f'標籤 {lab} 後面沒有 {roles}')


def settext(title, lab, value):
    """把標籤 lab 後面的文字欄（或數字欄）改成 value（AT-SPI EditableText，等同使用者整個改掉）。"""
    f = find_frame(title)
    node = _labelled(f, lab, ('text', 'spin button', 'password text'))
    node.queryEditableText().setTextContents(value)


def choose(title, lab, item):
    """標籤 lab 後面的下拉選單選 item。"""
    f = find_frame(title)
    node = _labelled(f, lab, ('combo box',))
    it = find(node, lambda n: n.getRoleName() == 'menu item' and (n.name or '') == item)
    if it is None:
        raise SystemExit(f'下拉選單沒有 {item}')
    it.queryAction().doAction(0)


def _text_of(n):
    try:
        t = n.queryText()
        return t.getText(0, t.characterCount)
    except NotImplementedError:
        return ''


def settextof(title, old, value):
    """內容是 old 的第一個文字欄改成 value（沒有標籤的欄位，例如層名稱、疊構厚度）。"""
    f = find_frame(title)
    node = find(f, lambda n: n.getRoleName() in ('text', 'spin button') and _text_of(n) == old)
    if node is None:
        raise SystemExit(f'找不到內容為 {old} 的文字欄')
    node.queryEditableText().setTextContents(value)


def chooseafter(title, old, item):
    """內容是 old 的文字欄之後（同一父節點）第一個下拉選單選 item。"""
    f = find_frame(title)
    tnode = find(f, lambda n: n.getRoleName() in ('text', 'label') and (_text_of(n) == old or (n.name or '') == old))
    if tnode is None:
        raise SystemExit(f'找不到 {old}')
    par = tnode.parent
    for i in range(tnode.getIndexInParent() + 1, par.childCount):
        c = par.getChildAtIndex(i)
        if c is not None and c.getRoleName() == 'combo box':
            it = find(c, lambda n: n.getRoleName() == 'menu item' and (n.name or '') == item)
            if it is None:
                raise SystemExit(f'下拉選單沒有 {item}')
            it.queryAction().doAction(0)
            return
    raise SystemExit(f'{old} 後面沒有下拉選單')


if __name__ == '__main__':
    cmd = sys.argv[1]
    if cmd == 'list':
        for f in frames():
            print(f.getRoleName(), '|', f.name)
    elif cmd == 'dump':
        dump(sys.argv[2], sys.argv[3])
    elif cmd == 'canvas':
        canvas(sys.argv[2])
    elif cmd == 'popup':
        dump_popup(sys.argv[2], sys.argv[3], *sys.argv[4:5])
    elif cmd == 'popupdo':
        popup_do(sys.argv[2])
    elif cmd == 'open':
        open_item(sys.argv[2], sys.argv[3])
    elif cmd == 'press':
        press(sys.argv[2], sys.argv[3])
    elif cmd == 'tree':
        tree(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
    elif cmd == 'settext':
        settext(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == 'choose':
        choose(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == 'settextof':
        settextof(sys.argv[2], sys.argv[3], sys.argv[4])
    elif cmd == 'chooseafter':
        chooseafter(sys.argv[2], sys.argv[3], sys.argv[4])
