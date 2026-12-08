# 用 AT-SPI 找對話框裡的控制項並以 xdotool 操作（對話框的版面會依內容變動，不能用固定座標）。D14-10，rec-fppad.sh 等用。
#   dlgdo.py text   <標題> <標籤[#第幾個同名標籤]> <值> [第幾個文字框，預設 1]   點標籤（或勾選框）右邊同一列的文字框，全選後輸入值再按 Tab
#   dlgdo.py check  <標題> <名稱> [on|off|toggle]       勾選框（依名稱）；預設 toggle
#   dlgdo.py combo  <標題> <標籤或目前文字> <選項>        打開下拉並點選選項（找不到選項時按 Esc 收起並以 2 結束）
#   dlgdo.py ctext  <標題> <目前文字> <值>               可編輯下拉（如 Angle）的文字部分
#   dlgdo.py button <標題> <名稱>                         按鈕
#   dlgdo.py tab    <標題> <名稱>                         分頁
#   dlgdo.py cell   <標題> <x> <y> <值>                   點對話框內相對座標 (x, y)（表格格子），輸入值後按 Return
#   dlgdo.py at     <標題> <x> <y>                        單擊對話框內相對座標 (x, y)（如表格下方的 + 按鈕）
import subprocess, sys, time
sys.path.insert(0, '/rec')
import menus, pyatspi


def xdo(*a):
    subprocess.run(['xdotool', *map(str, a)], check=False)


def ext(n):
    e = n.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    return e.x, e.y, e.width, e.height


def showing(n):
    st = n.getState()
    return st.contains(pyatspi.STATE_SHOWING) and st.contains(pyatspi.STATE_VISIBLE)


def nodes(f):
    out = []

    def walk(n, d):
        if d > 40:
            return
        for i in range(n.childCount):
            c = n.getChildAtIndex(i)
            if c is None:
                continue
            if showing(c):
                out.append(c)
                walk(c, d + 1)

    walk(f, 0)
    return out


def text_of(n):
    try:
        t = n.queryText()
        return t.getText(0, t.characterCount)
    except NotImplementedError:
        return ''


def click(n, dx=None):
    x, y, w, h = ext(n)
    xdo('mousemove', x + (w // 2 if dx is None else dx), y + h // 2, 'click', '1')
    time.sleep(0.5)


def fill(value):
    xdo('key', 'ctrl+a')
    time.sleep(0.2)
    if value == '':
        xdo('key', 'BackSpace')
    else:
        xdo('type', '--delay', '40', '--', value)
    time.sleep(0.3)
    xdo('key', 'Tab')
    time.sleep(0.6)


def by_label(f, lab, roles, nth=1):
    # 同名的標籤（如兩個「Y:」）用「Y:#2」指定第幾個（依畫面由上而下、由左而右）
    occ = 1
    if '#' in lab:
        lab, o = lab.rsplit('#', 1)
        occ = int(o)
    ns = nodes(f)
    ls = [n for n in ns if n.getRoleName() in ('label', 'check box') and (n.name or '').strip() == lab and showing(n)]
    ls.sort(key=lambda n: (ext(n)[1], ext(n)[0]))
    if len(ls) < occ:
        raise SystemExit(f'找不到第 {occ} 個標籤 {lab!r}')
    lx, ly, lw, lh = ext(ls[occ - 1])
    cy = ly + lh / 2
    cands = []
    for n in ns:
        if n.getRoleName() not in roles:
            continue
        x, y, w, h = ext(n)
        if x >= lx + lw - 2 and y <= cy <= y + h:
            cands.append((x, n))
    cands.sort(key=lambda c: c[0])
    if len(cands) < nth:
        raise SystemExit(f'標籤 {lab!r} 右邊找不到第 {nth} 個 {roles}')
    return cands[nth - 1][1]


def main():
    cmd, title = sys.argv[1], sys.argv[2]
    f = menus.find_frame(title)
    if cmd == 'text':
        n = by_label(f, sys.argv[3], ('text',), int(sys.argv[5]) if len(sys.argv) > 5 else 1)
        click(n)
        fill(sys.argv[4])
    elif cmd == 'check':
        want = sys.argv[4] if len(sys.argv) > 4 else 'toggle'
        for n in nodes(f):
            if n.getRoleName() in ('check box', 'radio button') and (n.name or '') == sys.argv[3]:
                on = n.getState().contains(pyatspi.STATE_CHECKED)
                if want == 'toggle' or (want == 'on') != on:
                    click(n, 9)
                return
        raise SystemExit(f'找不到勾選框 {sys.argv[3]!r}')
    elif cmd in ('combo', 'ctext'):
        ns = nodes(f)
        cname, occ = sys.argv[3], 1
        if '#' in cname:
            cname, o = cname.rsplit('#', 1)
            occ = int(o)
        target = sorted((n for n in ns if n.getRoleName() == 'combo box' and (n.name or '') == cname), key=lambda n: (ext(n)[1], ext(n)[0]))[occ - 1:occ]
        if not target:
            try:
                target = [by_label(f, sys.argv[3], ('combo box',))]
            except SystemExit:
                target = []
        if not target:
            raise SystemExit(f'找不到下拉 {sys.argv[3]!r}')
        c = target[0]
        if cmd == 'ctext':
            t = [n for n in nodes(c) if n.getRoleName() == 'text'] or [c]
            click(t[0])
            fill(sys.argv[4])
            return
        click(c)
        time.sleep(0.8)
        m = menus.popup_menu()
        if m is None:
            raise SystemExit('下拉沒有讀得到的選項清單')
        for i in range(m.childCount):
            it = m.getChildAtIndex(i)
            if it is not None and (it.name or '') == sys.argv[4]:
                click(it)
                time.sleep(0.8)
                return
        xdo('key', 'Escape')
        print(f'選項不存在：{sys.argv[4]!r}', file=sys.stderr)
        raise SystemExit(2)
    elif cmd in ('button', 'tab'):
        roles = ('push button', 'button', 'toggle button') if cmd == 'button' else ('page tab',)
        for n in nodes(f):
            if n.getRoleName() in roles and (n.name or '') == sys.argv[3]:
                click(n)
                time.sleep(0.8)
                return
        raise SystemExit(f'找不到 {roles[0]} {sys.argv[3]!r}')
    elif cmd == 'cell':
        x, y, _, _ = ext(f)
        xdo('mousemove', x + int(sys.argv[3]), y + int(sys.argv[4]), 'click', '--repeat', '2', '--delay', '150', '1')
        time.sleep(0.6)
        xdo('key', 'ctrl+a')
        xdo('type', '--delay', '40', '--', sys.argv[5])
        xdo('key', 'Return')
        time.sleep(0.6)
    elif cmd == 'at':
        x, y, _, _ = ext(f)
        xdo('mousemove', x + int(sys.argv[3]), y + int(sys.argv[4]), 'click', '1')
        time.sleep(0.8)
    else:
        raise SystemExit(f'未知指令 {cmd}')


main()
