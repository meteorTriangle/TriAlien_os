#!/bin/sh
# KiCad 10.0.8 PCB 編輯器偏好設定的效果（15-H4）：Colors 頁清單的最後幾項、Grids 頁的 Add Grid 對話框，
# 以及改 Display Options（格點 Lines／Small crosses、游標 Full window／45 degree）與 Origins & Axes（X、Y 反向）後的畫布與狀態列。
# 頁面樹不在 AT-SPI 中，以座標點選（同 rec-pcb46，座標取自 pcbprefs2-*.png）。執行方式：sh runrec.sh rec-pcb47.sh
. /t/common.sh
rm -rf /tmp/pcb && mkdir -p /tmp/pcb && cp -r /corpus/demos/pic_programmer /tmp/pcb/
pcbnew /tmp/pcb/pic_programmer/pic_programmer.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
prefs() {
  xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
  xdotool key ctrl+comma; sleep 5
  P=$(xdotool search --name "^Preferences$" | head -1)
  xdotool windowmove "$P" 0 0 windowsize "$P" 1380 860; sleep 3
}
page() { xdotool mousemove 76 "$1" click 1; sleep 3; }
ok() { xdotool mousemove 1321 857 click 1; sleep 3; }
# 畫布上：游標停在 (700,450)（十字線由 KiCad 自己畫，截圖看得到）
canvas() { xdotool mousemove 690 440; sleep 0.5; xdotool mousemove 700 450; sleep 2; import -window root "/out/$1.png"; }

canvas pcbprefs3-default
# Colors 頁：清單捲到底
prefs; page 305
xdotool mousemove 340 500
for _ in $(seq 80); do xdotool click 5; done; sleep 2
import -window root /out/pcbprefs3-colors-end.png
# Grids 頁：Add Grid（+）
page 242
xdotool mousemove 238 817 click 1; sleep 3
T=$($M list 2>/dev/null | sed -n 's/^[a-z]* | //p' | grep -v -- ' — PCB Editor$' | grep -v '^Preferences$' | grep -v '^$' | head -1)
echo "addgrid: $T" >&2
[ -n "$T" ] && $M tree "$T" /out/pcbprefs3-addgrid.txt >/dev/null 2>&1
import -window root /out/pcbprefs3-addgrid.png
xdotool key Escape; sleep 2
# Display Options：格點 Lines
page 221
xdotool mousemove 348 76 click 1; sleep 1
ok; canvas pcbprefs3-grid-lines
prefs; page 221
xdotool mousemove 421 76 click 1; sleep 1
ok; canvas pcbprefs3-grid-crosses
# 游標 Full window（格點換回 Dots）
prefs; page 221
xdotool mousemove 281 76 click 1; sleep 1
xdotool mousemove 238 304 click 1; sleep 1
ok; canvas pcbprefs3-cursor-full
prefs; page 221
xdotool mousemove 238 328 click 1; sleep 1
ok; canvas pcbprefs3-cursor-45
prefs; page 221
xdotool mousemove 238 280 click 1; sleep 1
ok
# Origins & Axes：X 向左、Y 向上
prefs; page 263
xdotool mousemove 238 233 click 1; sleep 1
xdotool mousemove 238 310 click 1; sleep 1
ok; canvas pcbprefs3-axes
xdotool key Escape; sleep 1
pkill pcbnew; sleep 4
cp "$HOME/.config/kicad/10.0/pcbnew.json" /out/pcbprefs3-pcbnew.json 2>/dev/null || echo "no pcbnew.json" >&2
pkill -9 pcbnew; sleep 1
echo finished
