#!/bin/sh
# Net Navigator：點選項目時的行為（含跨頁面）。輸出 /out/nn8-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets3
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
shotp() { xdotool mousemove 700 780; sleep 1.2; import -window root /out/nn8-$1.png; }
xdotool mousemove 291 90 click 1; sleep 1
xdotool mousemove 291 405 click 1; sleep 1
xdotool mousemove 80 150 click 3; sleep 1; $M popupdo "Expand All"; sleep 1.5
xdotool key Escape; sleep 0.5
xdotool mousemove 150 360 click 1; shotp 1-click-root-glabel
xdotool mousemove 150 423 click 1; shotp 2-click-sub-pin
xdotool mousemove 95 381 click 1; shotp 3-click-sub-node
xdotool mousemove 150 213 click 1; shotp 4-click-local-label
xdotool mousemove 85 276 click 1; shotp 5-click-root-node
xdotool mousemove 150 297 click 1; shotp 6-click-root-label
echo done
