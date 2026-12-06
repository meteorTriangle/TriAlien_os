#!/bin/sh
# DNP 標記的幾何：七個符號（旋轉、閘、LED、電晶體、連接器）各一份 DNP 與一般的畫面（同縮放）。輸出 /out/dnp3-<名稱>.png 與縮放值 dnp3-<名稱>.z
. /t/common.sh
python3 /t/dnpgen.py /tmp/ctxdemo
for k in r r90 gate led npn conn rmir; do
  for pre in nor dnp; do
    open_sch ${pre}_$k
    xdotool mousemove 1300 820 click 1; sleep 0.5; xdotool key Escape; sleep 1
    import -window root /out/dnp3-${pre}-$k.png
    close_all
  done
done
echo done
