#!/bin/sh
# Net Navigator：Collapse All 之後的樣子，以及再按 Expand All。輸出 /out/nn12-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
xdotool mousemove 291 90 click 1; sleep 1
xdotool mousemove 291 405 click 1; sleep 1
shotp() { xdotool mousemove 700 780; sleep 1.2; import -window root -crop 305x400+0+85 +repage /out/nn12-$1.png; }
xdotool mousemove 80 150 click 3; sleep 1; $M popupdo "Collapse All"; sleep 1.5; xdotool key Escape; shotp 1-collapsed
xdotool mousemove 80 150 click 3; sleep 1; $M popupdo "Expand All"; sleep 1.5; xdotool key Escape; shotp 2-expanded
xdotool mousemove 70 276 click 3; sleep 1; $M popupdo "Collapse All"; sleep 1.5; xdotool key Escape; shotp 3-collapsed-from-net
echo done
