#!/bin/sh
# KiCad 10.0.8 PCB 編輯器 Preferences › Colors 頁選 KiCad Classic：板子的內建 Classic 色彩是否和 Default 不同
# （rec-theme.sh 從原理圖的 Colors 頁匯出的 classic.json，board 區和 Default 完全一樣）。
# 選 Classic 截圖 → New Theme... 讓 KiCad 把 Classic 寫成 JSON → OK 後主畫面截圖。
# 執行方式：sh runrec.sh rec-pcb49.sh
. /t/common.sh
rm -rf /tmp/pcb && mkdir -p /tmp/pcb && cp -r /corpus/demos/pic_programmer /tmp/pcb/
pcbnew /tmp/pcb/pic_programmer/pic_programmer.kicad_pcb >/dev/null 2>&1 &
for _ in $(seq 90); do setup_wizard; $M list 2>/dev/null | grep -q -- " — PCB Editor" && break; sleep 1; done
sleep 8; setup_wizard; sleep 1
W=$(xdotool search --name " — PCB Editor" | head -1)
xdotool windowmove "$W" 0 0 windowsize "$W" 1400 900; sleep 3
xdotool windowactivate --sync "$W"; sleep 1
xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key Escape; sleep 0.5
xdotool key ctrl+comma; sleep 5
P=$(xdotool search --name "^Preferences$" | head -1)
xdotool windowmove "$P" 0 0 windowsize "$P" 1380 860; sleep 3
xdotool mousemove 76 305 click 1; sleep 3
xdotool mousemove 388 46 click 1; sleep 1.5
import -window root /out/pcbprefs5-combo.png
python3 /t/popsel.py "KiCad Classic (read-only)"; sleep 3
import -window root /out/pcbprefs5-classic.png
xdotool mousemove 388 46 click 1; sleep 1.5
python3 /t/popsel.py "New Theme..."; sleep 2
import -window root /out/pcbprefs5-newtheme.png
xdotool type --delay 80 "pclassic"; sleep 0.5; xdotool key Return; sleep 3
import -window root /out/pcbprefs5-after.png
xdotool mousemove 1320 857 click 1; sleep 4
import -window root /out/pcbprefs5-board.png
cp $HOME/.config/kicad/10.0/colors/*.json /out/ 2>&1
ls -la $HOME/.config/kicad/10.0/colors/ 2>&1
pkill -9 pcbnew; sleep 1
echo finished
