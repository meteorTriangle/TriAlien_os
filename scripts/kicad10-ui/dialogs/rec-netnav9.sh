#!/bin/sh
# Net Navigator：圖紙腳位、階層標籤、方向標籤、匯流排。輸出 /out/nn9-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets4
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
xdotool mousemove 291 90 click 1; sleep 1
xdotool mousemove 291 405 click 1; sleep 1
xdotool mousemove 80 150 click 3; sleep 1; $M popupdo "Expand All"; sleep 1.5
xdotool key Escape; sleep 0.5
xdotool mousemove 700 780; sleep 1
import -window root /out/nn9-1-expanded.png
echo done
