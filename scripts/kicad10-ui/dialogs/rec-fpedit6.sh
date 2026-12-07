#!/bin/sh
# KiCad 10.0.8 封裝編輯器第六輪（D14-3）：文字工具的放置流程與預設值、Shift 解除角度約束、Esc 之後工具是否還在、
# 熱鍵啟動的圓與弧、弧的連續角度追蹤、多邊形的 Esc／BackSpace、焊盤編號。環境變數 ONLY 限制要跑的實驗。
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
# 文字：對話框按 OK 之後文字跟著游標走（d-text2 的 Escape 把它取消了），再按一下才放下
run d-text3 'tb "$RT_TEXT"; click 2 2; sleep 3; xdotool type --delay 80 HELLO; sleep 1; key Return; sleep 2; shot d-text3-a; click 5 2; sleep 2; shot d-text3-b; key Escape; key Escape' /tmp/T3.fp
run d-text4 'move 2 2; key ctrl+shift+t; sleep 3; xdotool type --delay 80 HI; sleep 1; key Return; sleep 2; shot d-text4-a; click 5 2; sleep 1; key Escape; key Escape' /tmp/T3.fp
run d-text-cu 'layer "$L_FCU"; tb "$RT_TEXT"; click 2 2; sleep 3; shot d-text-cu-dlg; xdotool type --delay 80 X; sleep 1; key Return; sleep 2; click 5 2; sleep 1; key Escape; key Escape' /tmp/T3.fp
run d-text-fab2 'layer "$L_FAB"; tb "$RT_TEXT"; click 2 2; sleep 3; shot d-text-fab-dlg; xdotool type --delay 80 X; sleep 1; key Return; sleep 2; click 5 2; sleep 1; key Escape; key Escape' /tmp/T3.fp
run d-text-two 'tb "$RT_TEXT"; click 2 2; sleep 3; xdotool type --delay 80 A; sleep 1; key Return; sleep 2; click 5 2; sleep 3; shot d-text-two-a; xdotool type --delay 80 B; sleep 1; key Return; sleep 2; click -3 -3; sleep 1; key Escape; key Escape' /tmp/T3.fp
# 線：Shift 解除角度約束；Esc 之後工具還在不在；矩形完成後工具還在不在
run d-line-shift 'tb "$RT_LINE"; click -3 2; xdotool keydown shift; move 1 3; sleep 0.5; shot d-line-shift-prev; xdotool click 1; sleep 0.6; xdotool keyup shift; key Escape; key Escape' /tmp/T3.fp
run d-line-esc 'tb "$RT_LINE"; click -3 2; click 3 2; key Escape; click 0 -2; click 3 -2; key Escape; key Escape' /tmp/T3.fp
run d-rect-two 'tb "$RT_RECT"; click -3 -2; click 3 2; click -1 -1; click 1 1; key Escape; key Escape' /tmp/T3.fp
run d-line-tool-end 'tb "$RT_LINE"; click -3 2; dclick 3 2; click 0 -2; click 3 -2; key Escape; key Escape' /tmp/T3.fp
# 熱鍵啟動：圓（Ctrl+Shift+C）、弧（Ctrl+Shift+A）
run d-circle-hk 'move 0 0; key ctrl+shift+c; sleep 0.5; click 2 0; key Escape; key Escape' /tmp/T3.fp
run d-arc-hk 'move 0 0; key ctrl+shift+a; sleep 0.5; click 3 0; click 0 -3; key Escape; key Escape' /tmp/T3.fp
# 弧：圓心→起點→終點，終點跨過 180°（連續追蹤角度）以及反向
run d-arc4 'tb "$RT_ARC"; click 0 0; click 3 0; move 0 3; move -3 0; move 0 -3; click 0 -3; key Escape; key Escape' /tmp/T3.fp
run d-arc5 'tb "$RT_ARC"; click 0 0; click 3 0; move 0 3; click 0 3; key Escape; key Escape' /tmp/T3.fp
run d-arc6 'tb "$RT_ARC"; click 0 0; click 3 0; move 0 3; move -3 0; click -3 0; key Escape; key Escape' /tmp/T3.fp
# 多邊形：Esc 取消、BackSpace 刪最後一點（?）、Return
run d-poly-esc 'tb "$RT_POLY"; click -3 -2; click 3 -2; click 3 2; key Escape; key Escape' /tmp/T3.fp
run d-poly-bs 'tb "$RT_POLY"; click -3 -2; click 3 -2; click 3 2; key BackSpace; click -3 2; key End; key Escape' /tmp/T3.fp
# 焊盤：第三個與後續編號、熱鍵
run d-pad3 'tb "$RT_PAD"; click 3 2; click 4.5 2; click 6 2; key Escape; key Escape' /tmp/T3.fp
