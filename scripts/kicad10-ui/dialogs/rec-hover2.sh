#!/bin/sh
# Hovered items（續）：先按住 Ctrl 再把滑鼠移到超連結文字／文字方塊上（KiCad 對超連結的互動）。輸出 /out/hov2-*.png
. /t/common.sh
python3 /t/hovgen.py /tmp/ctxdemo
open_sch hov
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
xdotool keydown ctrl; sleep 0.5
i=1
for p in "607 288" "779 293" "610 336"; do
  set -- $p
  xdotool mousemove $(( $1 - 20 )) $(( $2 + 30 )); sleep 0.3
  xdotool mousemove $1 $2; sleep 0.3; xdotool mousemove $(( $1 + 3 )) $(( $2 + 1 )); sleep 1.5
  import -window root -crop 500x300+500+240 +repage PNG24:/out/hov2-$i.png
  i=$((i+1))
done
xdotool keyup ctrl
# 不按 Ctrl：停在文字上不動一段時間（工具提示？）
xdotool mousemove 600 288; sleep 0.3; xdotool mousemove 607 289; sleep 3
import -window root -crop 500x300+500+240 +repage PNG24:/out/hov2-tip.png
echo done
