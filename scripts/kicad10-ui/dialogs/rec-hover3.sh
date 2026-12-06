#!/bin/sh
# Hovered items（續）：滑鼠在各物件上靜止 4 秒（KiCad 的 hover 要等一下才生效）。輸出 /out/hov3-*.png
. /t/common.sh
python3 /t/hovgen.py /tmp/ctxdemo
open_sch hov
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
xdotool mousemove 1200 700; sleep 2
import -window root -crop 500x300+500+240 +repage PNG24:/out/hov3-0.png
i=1
for p in "607 288" "779 293" "610 336" "645 373" "598 398" "783 420" "627 477" "620 452" "675 463"; do
  set -- $p
  xdotool mousemove $(( $1 - 5 )) $(( $2 + 4 )); sleep 0.3; xdotool mousemove $1 $2; sleep 4
  import -window root -crop 500x300+500+240 +repage PNG24:/out/hov3-$i.png
  i=$((i+1))
done
echo done
