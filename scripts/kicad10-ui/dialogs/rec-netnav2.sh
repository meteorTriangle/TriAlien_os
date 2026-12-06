#!/bin/sh
# Net Navigator 的互動：展開節點、點選、右鍵、齒輪選單、過濾。輸出 /out/nn2-*.png
. /t/common.sh
python3 /t/netgen.py /tmp/ctxdemo >/dev/null
open_sch nets
$M open "Schematic Editor" "View/Panels/Net Navigator"; sleep 3
shotp() { import -window root /out/nn2-$1.png; }
# 展開 /NET_A 底下的 Root
xdotool mousemove 49 476 click 1; sleep 1.5; shotp 1-expand-root
# 點 /NET_A 這個網路
xdotool mousemove 80 455 click 1; sleep 1.5; shotp 2-click-net
# 右鍵 /NET_A
xdotool mousemove 80 455 click 3; sleep 1.5; shotp 3-rightclick-net
$M popup "Schematic Editor" /out/nn2-3-rightclick-net.txt >/dev/null 2>&1
xdotool key Escape; sleep 1
# 齒輪
xdotool mousemove 289 277 click 1; sleep 1.5; shotp 4-gear
$M popup "Schematic Editor" /out/nn2-4-gear.txt >/dev/null 2>&1
xdotool key Escape; sleep 1
echo done
