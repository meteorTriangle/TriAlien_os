# 讀出對話框（標題 argv[1]）裡每個分頁（page tab）的名稱與畫面中心座標，一行一個：`名稱<TAB>x<TAB>y`。rec-fpdlg.sh 逐頁點選用。
import sys
sys.path.insert(0, '/rec')
import menus, pyatspi
f = menus.find_frame(sys.argv[1])
fe = f.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
def walk(n, d):
    if d > 40: return
    for i in range(n.childCount):
        c = n.getChildAtIndex(i)
        if c is None: continue
        if c.getRoleName() == 'page tab' and c.getState().contains(pyatspi.STATE_SHOWING):
            e = c.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
            print(f'{c.name}\t{e.x + e.width // 2}\t{e.y + e.height // 2}')
        walk(c, d + 1)
walk(f, 0)
