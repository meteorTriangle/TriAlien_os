#!/bin/sh
# Drag net collisions（續）：M（Move）時各位置的畫面，以及 G 與 M 之後按 Esc 的結果。輸出 /out/drag2-*.png
. /t/common.sh
python3 /t/draggen.py /tmp/ctxdemo
open_sch drg
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
xdotool mousemove 419 458 click 1; sleep 1
xdotool key m; sleep 1
for dx in 0 200 600 780 804; do
  xdotool mousemove $((419 + dx)) 458; sleep 1.5
  import -window root PNG24:/out/drag2-m$dx.png
done
# 在碰撞位置放下
xdotool click 1; sleep 1.5
import -window root PNG24:/out/drag2-m-placed.png
xdotool key ctrl+z; sleep 1.5
import -window root PNG24:/out/drag2-m-undone.png
# G 放下
xdotool mousemove 419 458 click 1; sleep 1
xdotool key g; sleep 1
xdotool mousemove $((419 + 804)) 458; sleep 1.5
xdotool click 1; sleep 1.5
import -window root PNG24:/out/drag2-g-placed.png
echo done
