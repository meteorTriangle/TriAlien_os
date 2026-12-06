#!/bin/sh
# DNP 符號與一般符號的畫面對照（同一個符號、同一縮放），量出 DNP 的灰化與標記。輸出 /out/dnp2-*.png
. /t/common.sh
open_sch symbol
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
import -window root /out/dnp2-normal.png
close_all
sed -i 's/(dnp no)/(dnp yes)/' /tmp/ctxdemo/symbol/symbol.kicad_sch
open_sch symbol
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
import -window root /out/dnp2-dnp.png
# 選取 DNP 符號
xdotool mousemove 855 460 click 1; sleep 1
import -window root /out/dnp2-dnp-selected.png
cp /tmp/ctxdemo/symbol/symbol.kicad_sch /out/dnp2.kicad_sch
echo done
