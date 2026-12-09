#!/bin/sh
# KiCad 10.0.8 PCB 編輯器 Preferences › Colors 頁清單的最後幾項（rec-pcb47 只捲到 User.23）：捲到底截圖，色票取色用。
# 執行方式：sh runrec.sh rec-pcb48.sh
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
xdotool mousemove 340 500
for _ in $(seq 400); do xdotool click 5; done; sleep 2
import -window root /out/pcbprefs4-colors-end.png
for _ in $(seq 40); do xdotool click 4; done; sleep 2
import -window root /out/pcbprefs4-colors-mid.png
xdotool key Escape; sleep 1
pkill -9 pcbnew; sleep 1
echo finished
