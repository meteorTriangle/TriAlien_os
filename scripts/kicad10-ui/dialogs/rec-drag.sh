#!/bin/sh
# Drag net collisions：拖曳（G）R1 使其腳位落在 R2 的腳位上（兩個不同網路），拖曳中截圖。輸出 /out/drag-*.png
. /t/common.sh
python3 /t/draggen.py /tmp/ctxdemo
open_sch drg
xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
xdotool mousemove 419 458 click 1; sleep 1
xdotool key g; sleep 1
for dx in 200 400 600 780 804; do
  xdotool mousemove $((419 + dx)) 458; sleep 1.5
  import -window root PNG24:/out/drag-g$dx.png
done
xdotool key Escape; sleep 1
# 以 M（Move）做同樣的事
xdotool mousemove 419 458 click 1; sleep 1
xdotool key m; sleep 1
for dx in 804; do
  xdotool mousemove $((419 + dx)) 458; sleep 1.5
  import -window root PNG24:/out/drag-m$dx.png
done
xdotool key Escape; sleep 1
echo done
