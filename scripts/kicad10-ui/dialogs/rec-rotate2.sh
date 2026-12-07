#!/bin/sh
# 單一導線／匯流排／2 點折線的旋轉（R）樞紐，補 rec-rotate.sh：/out/rot2-<名稱>-<鍵>.kicad_sch
. /t/common.sh
BODY_wv='(wire (pts (xy 100 80) (xy 100 120)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000011"))'
BODY_wrev='(wire (pts (xy 120 100) (xy 80 100)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000012"))'
BODY_wlong='(wire (pts (xy 70 100) (xy 130 100)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000013"))'
BODY_bus='(bus (pts (xy 80 100) (xy 120 100)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000014"))'
BODY_pl2='(polyline (pts (xy 80 100) (xy 120 90)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000015"))'
BODY_w2='(wire (pts (xy 80 100) (xy 120 100)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000016"))'
for n in wv wrev wlong bus pl2 w2; do
  for k in r x y; do
    eval "b=\$BODY_$n"
    mk t "$b"
    open_sch t
    xdotool mousemove 1300 820 click 1; sleep 0.4
    xdotool key ctrl+a; sleep 0.8
    xdotool key $k; sleep 1
    [ $n = w2 ] && { xdotool key $k; sleep 1; }
    xdotool key ctrl+s; sleep 2
    cp /tmp/ctxdemo/t/t.kicad_sch /out/rot2-$n-$k.kicad_sch
    close_all
  done
done
echo done
