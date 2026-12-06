#!/bin/sh
# Net Navigator 的點選行為與過濾。輸出 /out/nn5-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
shotp() { import -window root /out/nn5-$1.png; }
xdotool mousemove 291 90 click 1; sleep 1
xdotool mousemove 291 405 click 1; sleep 1
xdotool mousemove 80 150 click 3; sleep 1; $M popupdo "Expand All"; sleep 1.5
xdotool key Escape; sleep 0.5
shotp 0-start
xdotool mousemove 150 444 click 1; sleep 1.5; shotp 1-click-label
xdotool mousemove 150 486 click 1; sleep 1.5; shotp 2-click-pin
xdotool mousemove 150 465 click 1; sleep 0.2; xdotool click 1; sleep 1.5; shotp 3-dblclick-label
xdotool mousemove 70 402 click 1; sleep 1.5; shotp 4-click-net-expanded
xdotool mousemove 80 423 click 1; sleep 1.5; shotp 5-click-sheet
xdotool mousemove 1200 700 click 1; sleep 1.5; shotp 6-click-canvas
xdotool mousemove 150 118 click 1; xdotool type "net_a"; sleep 1.5; shotp 7-filter-neta
xdotool key ctrl+a; xdotool type "NET*"; sleep 1.5; shotp 8-filter-wild
xdotool key ctrl+a; xdotool type "ne?_a"; sleep 1.5; shotp 9-filter-q
xdotool key ctrl+a; xdotool type "zzz"; sleep 1.5; shotp 10-filter-none
echo done
