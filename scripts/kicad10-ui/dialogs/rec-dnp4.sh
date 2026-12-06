#!/bin/sh
# DNP 標記的幾何（受控實驗）：自訂長方形符號（無欄位）加不同的腳位。輸出 /out/dnp4-<名稱>.png
. /t/common.sh
python3 /t/dnpgen2.py /tmp/ctxdemo
for k in b1 b2 b3 b4 p1 p2 p3; do
  open_sch dnpbox_$k
  xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
  import -window root /out/dnp4-$k.png
  close_all
done
echo done
