# 等彈出選單出現後，點選名稱為 argv[1] 的項目（rec-theme.sh 用）。
import subprocess, sys, time
sys.path.insert(0, '/rec')
import menus, pyatspi
want = sys.argv[1]
for _ in range(20):
    m = menus.popup_menu()
    if m is not None:
        break
    time.sleep(0.5)
else:
    print('NO POPUP'); sys.exit(1)
names = []
for i in range(m.childCount):
    c = m.getChildAtIndex(i)
    if c is None: continue
    names.append(c.name)
    if c.name == want:
        e = c.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
        subprocess.run(['xdotool', 'mousemove', str(e.x + e.width // 2), str(e.y + e.height // 2), 'click', '1'])
        print('CLICK', want); sys.exit(0)
print('NOT FOUND', want, names); sys.exit(1)
