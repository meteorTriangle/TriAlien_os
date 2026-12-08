#!/bin/sh
# KiCad 10.0.8 圖形與文字 Properties 對話框的行為（D14-10，14-D）：選取物件按 E，用 dlgdo.py 依標籤改欄位後 OK，
# （對話框標題的變數不能叫 X／Y：common.sh 的 setup_wizard 用 xdotool getwindowgeometry --shell 會覆寫 X、Y。）
# 存回電路板；存下的封裝寫到 /out/fpedit-<實驗>.txt。執行方式同 rec-fpedit.sh（腳本換成 /t/rec-fpshape.sh）。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd roundrect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "2" thru_hole oval (at 4 2) (size 2 1.4) (drill oval 1.2 0.6) (layers "*.Cu" "*.Mask"))
  (pad "" np_thru_hole circle (at 0 3) (size 1.2 1.2) (drill 1.2) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type default)) (layer "F.SilkS"))
  (fp_rect (start -5 3) (end -2 5) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_circle (center 0 0) (end 1.5 0) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
  (fp_arc (start -2 -2) (mid -1 -3) (end 0 -2) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_poly (pts (xy 2 -3) (xy 4 -3) (xy 3 -1.5)) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_text user "HELLO" (at 2.5 4.5 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
 )
FP
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
L='Segment Properties'; R='Rectangle Properties'; C='Circle Properties'; A='Arc Properties'; G='Polygon Properties'; TX='Footprint Text Properties'
line() { click 0 -4; key e; waitdlg "$L"; }
rect() { click -5 4; key e; waitdlg "$R"; }
circ() { click 1.5 0; key e; waitdlg "$C"; }
arc() { click -1 -3; key e; waitdlg "$A"; }
poly() { click 3 -3; key e; waitdlg "$G"; }
txt() { click 2.5 4.5; key e; waitdlg "$TX"; }
ok() { D button "$1" OK; sleep 1.5; }

run sh-base ':'
# 線段
run sh-ln-ok 'line; ok "$L"'
run sh-ln-end 'line; D text "$L" "X:#2" 4; D text "$L" "Y:#2" -3.5; ok "$L"'
run sh-ln-w 'line; D text "$L" "Line width:" 0.2; ok "$L"'
run sh-ln-dash 'line; D combo "$L" "Line style:" Dashed; ok "$L"'
run sh-ln-dd 'line; D combo "$L" "Line style:" Dash-Dot-Dot; ok "$L"'
run sh-ln-lay 'line; D combo "$L" "Layer:" F.Fab; ok "$L"'
run sh-ln-cu 'line; D combo "$L" "Layer:" F.Cu; ok "$L"'
run sh-ln-mask 'line; D combo "$L" "Layer:" F.Cu; sleep 1; D check "$L" "Solder mask" on; sleep 1; D text "$L" "Expansion:" 0.05; ok "$L"'
run sh-ln-len 'line; D tab "$L" "By Length and Angle"; sleep 1; D text "$L" "Length:" 8; D text "$L" "Angle:" 30; ok "$L"'
# 矩形
run sh-rc-ok 'rect; ok "$R"'
run sh-rc-end 'rect; D text "$R" "X:#2" -1; ok "$R"'
run sh-rc-round 'rect; D check "$R" "Rounded rectangle" on; sleep 1; D text "$R" "Corner radius:" 0.5; ok "$R"'
run sh-rc-fill 'rect; D combo "$R" "Fill:" Solid; ok "$R"'
run sh-rc-hatch 'rect; D combo "$R" "Fill:" Hatch; ok "$R"'
run sh-rc-xhatch 'rect; D combo "$R" "Fill:" Cross-hatch; ok "$R"'
run sh-rc-size 'rect; D tab "$R" "By Center and Size"; sleep 1; D text "$R" "Width:" 4; D text "$R" "Height:" 1; ok "$R"'
# 圓
run sh-ci-r 'circ; D text "$C" "Radius:" 2; ok "$C"'
run sh-ci-fill 'circ; D combo "$C" "Fill:" Solid; ok "$C"'
run sh-ci-c 'circ; D text "$C" "X:" 0.5; ok "$C"'
# 弧
run sh-ar-ok 'arc; ok "$A"'
run sh-ar-ang 'arc; D text "$A" "Included Angle:" 90; ok "$A"'
run sh-ar-c 'arc; D text "$A" "X:" -1.5; ok "$A"'
run sh-ar-sme 'arc; D tab "$A" "By Start/Mid/End"; sleep 1; D text "$A" "Y:#2" -3.5; ok "$A"'
# 多邊形
run sh-po-fill 'poly; D combo "$G" "Fill:" Solid; ok "$G"'
run sh-po-w 'poly; D text "$G" "Line width:" 0.25; ok "$G"'
# 文字
run sh-tx-ok 'txt; ok "$TX"'
run sh-tx-text 'txt; D text "$TX" "Text:" BYE; ok "$TX"'
run sh-tx-size 'txt; D text "$TX" "Width:" 1.5; D text "$TX" "Height:" 1.2; D text "$TX" "Thickness:" 0.2; ok "$TX"'
run sh-tx-lay 'txt; D combo "$TX" "Layer:" F.Silkscreen; ok "$TX"'
run sh-tx-ko 'txt; D check "$TX" Knockout on; ok "$TX"'
run sh-tx-up 'txt; D check "$TX" "Keep upright" off; ok "$TX"'
run sh-tx-rot 'txt; D ctext "$TX" "Orientation:" 90; ok "$TX"'
run sh-tx-pos 'txt; D text "$TX" "Offset X:" 1; D text "$TX" "Offset Y:" 4; ok "$TX"'
echo finished >&2
