#!/bin/sh
# DNP 標記的幾何（受控實驗二）：腳位文字隱藏，腳位長度與方向不同的長方形符號。輸出 /out/dnp5-<名稱>.png
. /t/common.sh
python3 /t/dnpgen2.py /tmp/ctxdemo
for k in q1 q2 q3 q4 q5 q6 q7; do
  open_sch dnpbox_$k
  xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
  import -window root PNG24:/out/dnp5-$k.png
  close_all
done
echo done
