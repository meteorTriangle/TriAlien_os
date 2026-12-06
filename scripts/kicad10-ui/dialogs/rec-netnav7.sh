#!/bin/sh
# Net Navigator：階層（子頁面）的節點名稱與點選行為，以及更多過濾字串。輸出 /out/nn7-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets3
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
shotp() { import -window root /out/nn7-$1.png; }
xdotool mousemove 291 90 click 1; sleep 1
xdotool mousemove 291 405 click 1; sleep 1
shotp 0-start
xdotool mousemove 80 150 click 3; sleep 1; $M popupdo "Expand All"; sleep 1.5
xdotool key Escape; sleep 0.5
xdotool mousemove 700 600; sleep 1
shotp 1-expanded
echo done
