#!/bin/sh
# KiCad 10.0.8 封裝編輯器第五輪（D14-3）：多選翻面的樞紐、拖曳移動的格點吸附、框選疊層。環境變數 ONLY 限制要跑的實驗。
. /t/fpedit-lib.sh
CALIB=1
cat > /tmp/T3.fp <<'FP'
 (footprint "lib:T3" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T3" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -6 0) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "3" smd rect (at 0 4) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
 )
FP
# T4：T3 加上矩形、圓、貝茲曲線，用來看 Properties 面板
cat > /tmp/T4.fp <<'FP'
 (footprint "lib:T4" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T4" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -6 0) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "3" smd rect (at 0 4) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole oval (at 6 0 90) (size 2 1.2) (drill oval 1.2 0.6) (layers "*.Cu" "*.Mask"))
  (fp_rect (start -4 -3) (end -1 -1) (stroke (width 0.1) (type solid)) (fill no) (layer "F.Fab"))
  (fp_rect (start 1 -3) (end 4 -1) (stroke (width 0.1) (type solid)) (fill yes) (layer "F.SilkS"))
  (fp_circle (center 3 2) (end 4.5 2) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
  (fp_arc (start -4 3) (mid -3.41421 1.58579) (end -2 1) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_poly (pts (xy -2 3) (xy 0 2) (xy -1 4.5)) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
  (fp_line (start 1 3) (end 2.5 4.5) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_text user "AB" (at 4 4.5 15) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (fp_curve (pts (xy 4.5 -4.5) (xy 5 -3) (xy 6 -2) (xy 7 -4)) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
 )
FP
# 右側工具列的按鈕（畫面座標）
RT_PAD="1199 145"; RT_LINE="1199 217"; RT_ARC="1199 249"; RT_RECT="1199 281"; RT_CIRCLE="1199 313"; RT_POLY="1199 345"; RT_TEXT="1199 441"
# Appearance 面板的層（畫面座標）：F.Cu、F.Silkscreen、F.Courtyard、F.Fab、Edge.Cuts
L_FCU="1293 153"; L_SILK="1316 279"; L_CRTYD="1304 459"; L_FAB="1296 495"; L_EDGE="1297 423"
layer() { tb "$1"; }
scroll() { xdotool mousemove 150 500; sleep 0.3; for _ in $(seq 25); do xdotool click 5; sleep 0.05; done; sleep 0.5; }

cat > /tmp/T2.fp <<'FP'
 (footprint "lib:T2" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T2" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd roundrect (at -6 0 30) (size 2 1) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "2" thru_hole oval (at 6 0 90) (size 2 1.2) (drill oval 1.2 0.6) (layers "*.Cu" "*.Mask"))
  (pad "3" smd rect (at 0 4) (size 1 1) (layers "F.Cu"))
  (fp_arc (start 4 -3) (mid 3.41421 -4.41421) (end 2 -5) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_poly (pts (xy -8 -3.5) (xy -5 -3.5) (xy -6.5 -5)) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
  (fp_text user "AB" (at 6 -4 15) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (fp_line (start -2 -2) (end 1 -3.3) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
 )
FP
# 多選翻面的樞紐：外框中心 x 分別是 3.05（焊盤 2＋3）、-3.74（焊盤 1＋3）、-0.21（焊盤 1＋2）
run fp-p23 'click 6 0; sclick 0 4; key f' /tmp/T2.fp
run fp-p13 'click -6 0; sclick 0 4; key f' /tmp/T2.fp
run fp-p12 'click -6 0; sclick 6 0; key f' /tmp/T2.fp
run fp-p13t 'click -6 0; sclick 0 4; sclick 6 -4; key f' /tmp/T2.fp
# 同樣的選取做鏡射與旋轉，確認這三種操作各自的樞紐
run mh-p23 'click 6 0; sclick 0 4; tb "$TB_MIR_H"' /tmp/T2.fp
run mv-p23 'click 6 0; sclick 0 4; tb "$TB_MIR_V"' /tmp/T2.fp
run rot-p23 'click 6 0; sclick 0 4; key r' /tmp/T2.fp
run rot-p13 'click -6 0; sclick 0 4; key r' /tmp/T2.fp

# 拖曳移動：未選取的物件按住拖曳是框選（第三輪實測焊盤沒有移動）；先選取再拖曳呢？格點如何吸附？
dragmid() { a=$(at "$1" "$2"); b=$(at "$3" "$4"); n=$5; set -- $a $b; xdotool mousemove "$1" "$2"; sleep 0.3; xdotool mousedown 1; sleep 0.3
  for i in 1 2 3 4 5 6 7 8; do xdotool mousemove $(( $1 + ($3 - $1) * i / 8 )) $(( $2 + ($4 - $2) * i / 8 )); sleep 0.1; done
  sleep 0.5; shot "$n"; xdotool mouseup 1; sleep 0.6; }
run drag-sel 'click -6 0; drag -6 0 -3 2' /tmp/T3.fp
run drag-sel-offgrid 'click -6 0; drag -6 0 -2.75 2.25' /tmp/T3.fp
run drag-sel-edge 'click -6 0; drag -6.3 0.3 -3 2' /tmp/T3.fp
run drag-sel-mid 'click -6 0; dragmid -6 0 -3 2 drag-sel-mid' /tmp/T3.fp
run drag-two 'click -6 0; sclick 0 4; drag -6 0 -3 2' /tmp/T3.fp
run drag-sel-t4 'click -4 -2; drag -4 -2 -2 0' /tmp/T4.fp
