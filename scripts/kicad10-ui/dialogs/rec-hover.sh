#!/bin/sh
# Hovered items：滑鼠停在各種物件上的畫面（帶超連結的文字、文字方塊、導線、標籤、符號、圖紙）。輸出 /out/hov-*.png
. /t/common.sh
python3 /t/hovgen.py /tmp/ctxdemo
open_sch hov
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
import -window root /out/hov-0.png
i=1
for p in "607 288" "779 293" "610 336" "645 373" "598 398" "783 420" "627 477"; do
  set -- $p
  xdotool mousemove $1 $2; sleep 0.3; xdotool mousemove $(( $1 + 2 )) $(( $2 + 1 )); sleep 1.2
  import -window root -crop 500x300+500+240 +repage PNG24:/out/hov-$i.png
  xdotool keydown ctrl; sleep 0.8
  import -window root -crop 500x300+500+240 +repage PNG24:/out/hov-$i-ctrl.png
  xdotool keyup ctrl; sleep 0.3
  i=$((i+1))
done
echo done
