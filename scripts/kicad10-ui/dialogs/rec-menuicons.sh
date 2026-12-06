#!/bin/sh
# 原理圖編輯器選單項目的圖示：每個選單展開後截圖（只含選單區域）。輸出 /out/mi-*.png
. /t/common.sh
open_sch symbol
i=0
for x in 19 59 103 153 210 266 313 363 420; do
  i=$((i+1))
  xdotool mousemove $x 31 click 1; sleep 1.2
  import -window root -crop 460x900+$((x>40?x-20:0))+19 +repage /out/mi-$i.png
  xdotool key Escape; sleep 0.6
done
echo done
