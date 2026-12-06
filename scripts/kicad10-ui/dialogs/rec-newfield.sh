#!/bin/sh
# 「+」新增欄位時的預設名稱：符號（5 個欄位）、圖紙（2 個欄位 + 已加的）。輸出 /out/nf-*.png
. /t/common.sh
open_sch symbol
xdotool mousemove 855 460 click 1; sleep 0.5; xdotool key e; sleep 3
xdotool mousemove 228 447 click 1; sleep 1.5
import -window root -crop 1020x330+190+260 +repage /out/nf-1-symbol-add1.png
xdotool mousemove 228 447 click 1; sleep 1.5
import -window root -crop 1020x330+190+260 +repage /out/nf-2-symbol-add2.png
xdotool mousemove 1056 731 click 1; sleep 2
close_all
open_sch sheet
xdotool mousemove 700 450 click 1; sleep 0.5; xdotool key e; sleep 3
import -window root /out/nf-3-sheet.png
$M list > /out/nf-3-windows.txt 2>&1
echo done
