# 點開對話框（標題 argv[1]）中每個可用的下拉選單，以 menus.popup_menu() 讀出選項後按 Esc 關閉。由 rec-combos.sh 呼叫。
import subprocess, sys, time
sys.path.insert(0, '/rec')
import menus, pyatspi
title = sys.argv[1]
f = menus.find_frame(title)
combos = []
def walk(n, d):
    if d > 40: return
    for i in range(n.childCount):
        c = n.getChildAtIndex(i)
        if c is None: continue
        st = c.getState()
        if c.getRoleName() == 'combo box' and st.contains(pyatspi.STATE_SHOWING) and st.contains(pyatspi.STATE_SENSITIVE):
            e = c.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            combos.append((c.name or '', e.x + e.width // 2, e.y + e.height // 2))
        walk(c, d + 1)
walk(f, 0)
for name, x, y in combos:
    subprocess.run(['xdotool', 'mousemove', str(x), str(y), 'click', '1'])
    time.sleep(1.2)
    m = menus.popup_menu()
    items = []
    cur = None
    if m is not None:
        for i in range(m.childCount):
            c = m.getChildAtIndex(i)
            if c is not None:
                items.append(c.name or ('---' if c.getRoleName() == 'separator' else ''))
                if (c.name or '') == name and cur is None: cur = c
    print(f'COMBO {title} | {name!r} @{x},{y} -> {items}', flush=True)
    if cur is not None:
        # 點目前的選項把清單收起來（值不變）；有些下拉的清單收不到 Esc
        e = cur.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
        subprocess.run(['xdotool', 'mousemove', str(e.x + e.width // 2), str(e.y + e.height // 2), 'click', '1'])
    elif m is not None:
        subprocess.run(['xdotool', 'key', 'Escape'])
    else:
        # AT-SPI 讀不到的彈出清單：Esc 會直接關掉對話框，改點對話框的標題列（清單外、不是任何控制項）把清單收起來
        fe = f.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
        subprocess.run(['xdotool', 'mousemove', str(fe.x + fe.width // 2), str(fe.y + 8), 'click', '1'])
    time.sleep(0.6)
