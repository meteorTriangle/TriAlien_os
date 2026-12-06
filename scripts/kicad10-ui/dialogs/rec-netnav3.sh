#!/bin/sh
# Net Navigator：關掉其他面板讓它變高，展開全部讀所有項目的文字；齒輪選單；點項目的行為。輸出 /out/nn3-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
shotp() { import -window root /out/nn3-$1.png; }
xdotool mousemove 291 90 click 1; sleep 1       # 關 Properties
xdotool mousemove 291 405 click 1; sleep 1      # 關 Hierarchy
shotp 0-closed
xdotool mousemove 289 119 mousedown 1; sleep 0.4; xdotool mouseup 1; sleep 1.5; shotp 1-gear
$M popup "Schematic Editor" /out/nn3-1-gear.txt >/dev/null 2>&1
xdotool key Escape; sleep 1
xdotool mousemove 80 150 click 3; sleep 1; $M popupdo "Expand All"; sleep 1.5; shotp 2-expanded
for i in 1 2 3; do xdotool mousemove 150 300 click 5 click 5 click 5; sleep 0.7; shotp 3-scroll$i; done
echo done
