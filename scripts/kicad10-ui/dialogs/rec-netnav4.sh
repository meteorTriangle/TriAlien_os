#!/bin/sh
# Net Navigator 的排序：許多命名網路。輸出 /out/nn4-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets2
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
shotp() { import -window root /out/nn4-$1.png; }
xdotool mousemove 291 90 click 1; sleep 1
xdotool mousemove 291 405 click 1; sleep 1
xdotool mousemove 291 719 click 1; sleep 1
shotp 0-sorted
echo done
