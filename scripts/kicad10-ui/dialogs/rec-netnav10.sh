#!/bin/sh
# 右鍵「Find in Net Navigator」：面板原本隱藏時與已開啟時的反應。輸出 /out/nn10-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets
shotp() { xdotool mousemove 700 780; sleep 1.2; import -window root /out/nn10-$1.png; }
xdotool mousemove 416 345 click 3; sleep 1; $M popup "Schematic Editor" /out/nn10-menu.txt >/dev/null 2>&1; $M popupdo "Find in Net Navigator"; sleep 2.5
shotp 1-hidden-panel
xdotool mousemove 1100 700 click 1; sleep 1
xdotool mousemove 855 345 click 3; sleep 1; $M popupdo "Find in Net Navigator"; sleep 2.5
shotp 2-second
xdotool mousemove 1293 345 click 3; sleep 1; $M popupdo "Find in Net Navigator"; sleep 2.5
shotp 3-r3
echo done
