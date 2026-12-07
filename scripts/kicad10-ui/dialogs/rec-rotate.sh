#!/bin/sh
# 單一圖形物件旋轉（R）／鏡射（X、Y）的樞紐：每種物件一份原理圖，全選後按鍵、存檔，複製 .kicad_sch 到 /out/rot-<名稱>-<鍵>.kicad_sch
. /t/common.sh
BODY_wire='(wire (pts (xy 80 100) (xy 120 100)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000001"))'
BODY_rect='(rectangle (start 90.17 95.25) (end 110.49 105.41) (stroke (width 0) (type default)) (fill (type none)) (uuid "b0000000-0000-0000-0000-000000000002"))'
BODY_poly='(polyline (pts (xy 80 100) (xy 120 90) (xy 110 110)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000003"))'
BODY_ra='(rule_area (exclude_from_sim no) (in_bom yes) (on_board yes) (dnp no) (polyline (pts (xy 100 100) (xy 140 100) (xy 120 130)) (stroke (width 0) (type dash)) (fill (type none)) (uuid "b0000000-0000-0000-0000-000000000004")))'
BODY_circ='(circle (center 100 100) (radius 10) (stroke (width 0) (type default)) (fill (type none)) (uuid "b0000000-0000-0000-0000-000000000005"))'
BODY_arc='(arc (start 100 90) (mid 110 100) (end 100 110) (stroke (width 0) (type default)) (fill (type none)) (uuid "b0000000-0000-0000-0000-000000000006"))'
BODY_junc='(wire (pts (xy 80 100) (xy 120 100)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000007"))
(wire (pts (xy 100 80) (xy 100 100)) (stroke (width 0) (type default)) (uuid "b0000000-0000-0000-0000-000000000008"))'
for n in wire rect poly ra circ arc junc; do
  for k in r x y; do
    eval "b=\$BODY_$n"
    mk t "$b"
    open_sch t
    xdotool mousemove 1300 820 click 1; sleep 0.4
    xdotool key ctrl+a; sleep 0.8
    xdotool key $k; sleep 1
    xdotool key ctrl+s; sleep 2
    cp /tmp/ctxdemo/t/t.kicad_sch /out/rot-$n-$k.kicad_sch
    close_all
  done
done
echo done
