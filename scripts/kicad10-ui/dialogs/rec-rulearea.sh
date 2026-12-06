#!/bin/sh
# 規則區域（Place › Draw Rule Areas）：在空白原理圖上畫一個多邊形，每步截圖，存檔後複製 .kicad_sch。輸出 /out/ra-*.png、/out/ra.kicad_sch
. /t/common.sh
mk ra ''
open_sch ra
P() { $M open "ra — Schematic Editor" "Place/$1"; sleep 1; }
c() { xdotool mousemove "$1" "$2" click 1; sleep 0.8; }
mv() { xdotool mousemove "$1" "$2"; sleep 0.8; }
shot() { import -window root PNG24:/out/ra-$1.png; }
P "Draw Rule Areas"; shot 0-tool
c 500 300; mv 700 300; shot 1-first-seg; c 700 300; mv 700 450; shot 2-second-seg; c 700 450; mv 560 500; shot 3-third; c 560 500; mv 500 300; shot 4-closing
xdotool mousemove 500 300 click --repeat 2 --delay 80 1; sleep 1.5; shot 5-done
sleep 1
# 屬性對話框是否跳出
$M list 2>/dev/null | head -5 > /out/ra-windows.txt
xdotool key Escape; sleep 1; shot 6-esc
# 選取它看顏色與屬性
xdotool mousemove 600 300 click 1; sleep 1; shot 7-selected
xdotool key e; sleep 3; shot 8-edit
$M list 2>/dev/null | head -8 >> /out/ra-windows.txt
xdotool key Escape; sleep 1
xdotool key ctrl+s; sleep 2
cp /tmp/ctxdemo/ra/ra.kicad_sch /out/ra.kicad_sch
echo done
