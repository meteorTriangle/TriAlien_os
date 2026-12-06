#!/bin/sh
# DNP 標記（圖紙）：三種大小的 DNP 圖紙。輸出 /out/dnp6-<名稱>.png
. /t/common.sh
python3 /t/dnpgen3.py /tmp/ctxdemo
for k in s1 s2 s3; do
  open_sch dnpsheet_$k
  xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
  import -window root PNG24:/out/dnp6-$k.png
  close_all
done
echo done
