#!/bin/sh
# DNP 標記的畫法（Colors 頁的 DNP markers）：符號與圖紙設為 Do not populate 後的畫面。輸出 /out/dnp-*.png、/out/dnp-*.kicad_sch
. /t/common.sh
for d in symbol sheet; do
  sed -i 's/(dnp no)/(dnp yes)/' /tmp/ctxdemo/$d/$d.kicad_sch
  grep -c "(dnp yes)" /tmp/ctxdemo/$d/$d.kicad_sch
  open_sch $d
  xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
  import -window root /out/dnp-$d.png
  close_all
done
echo done
