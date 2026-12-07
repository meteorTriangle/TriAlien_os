#!/bin/sh
# KiCad 10.0.8 封裝編輯器第四輪（D14-3）：Properties 面板的下拉選項（wxPropertyGrid 不在 AT-SPI 中，截圖抄錄）、
# 多選的訊息面板（Selected Items／Selected 2D Total Area）與合併的列。環境變數 ONLY 限制要跑的實驗。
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


# 點值欄開啟編輯，再點右側下拉箭頭展開清單，截圖後關閉
popup() { xdotool mousemove 220 "$1"; sleep 0.3; xdotool click 1; sleep 0.8; xdotool mousemove 287 "$1"; sleep 0.3; xdotool click 1; sleep 1.2; shot "$2"; xdotool key Escape; sleep 0.4; xdotool key Escape; sleep 0.4; }

# ── Properties 面板的下拉清單 ──
run pc-padtype 'click -6 0; popup 247 pc-padtype-a' /tmp/T4.fp
run pc-padshape 'click -6 0; popup 269 pc-padshape-a' /tmp/T4.fp
run pc-padfab 'click -6 0; popup 401 pc-padfab-a' /tmp/T4.fp
run pc-padcu 'click -6 0; popup 423 pc-padcu-a' /tmp/T4.fp
run pc-padpost 'click -6 0; popup 511 pc-padpost-a' /tmp/T4.fp
run pc-padback 'click -6 0; popup 577 pc-padback-a' /tmp/T4.fp
run pc-padzone 'click -6 0; popup 709 pc-padzone-a' /tmp/T4.fp
run pc-thruhole 'click 6 0; popup 357 pc-thruhole-a' /tmp/T4.fp
run pc-thrupost 'click 6 0; popup 489 pc-thrupost-a' /tmp/T4.fp
run pc-textfont 'click 4 4.5; popup 291 pc-textfont-a' /tmp/T4.fp
run pc-texthj 'click 4 4.5; popup 467 pc-texthj-a' /tmp/T4.fp
run pc-textvj 'click 4 4.5; popup 489 pc-textvj-a' /tmp/T4.fp
run pc-textlayer 'click 4 4.5; popup 203 pc-textlayer-a' /tmp/T4.fp
run pc-rectstyle 'click -4 -2; popup 401 pc-rectstyle-a' /tmp/T4.fp
run pc-rectfill 'click -4 -2; popup 423 pc-rectfill-a' /tmp/T4.fp
run pc-rectlayer 'click -4 -2; popup 159 pc-rectlayer-a' /tmp/T4.fp
run pc-fpzone ': ; popup 621 pc-fpzone-a' /tmp/T4.fp
# ── 其他種類的單選 ──
run pr-poly2 'click -1 2.5' /tmp/T4.fp
run pr-curve 'click 4.5 -4.5' /tmp/T4.fp
# ── 多選：訊息面板與合併後的列 ──
run pr-rc 'click -4 -2; sclick 4.5 2' /tmp/T4.fp
run pr-lc 'click 1.75 3.75; sclick 4.5 -4.5' /tmp/T4.fp
run pr-pads23 'click 0 4; sclick 6 0' /tmp/T4.fp
run pr-textref 'click 4 4.5; sclick 0 -6' /tmp/T4.fp
run pr-circarc 'click 4.5 2; sclick -3.41 1.59' /tmp/T4.fp
run pr-padrect 'click -6 0; sclick -4 -2' /tmp/T4.fp

# ── 各種焊盤形狀與類型的 Properties 列（T5）──
cat > /tmp/T5.fp <<'FP'
 (footprint "lib:T5" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T5" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd roundrect (at -6 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "3" smd rect (at 0 4) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "4" smd trapezoid (at -3 -3) (size 1.5 1) (rect_delta 0.2 0) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "5" smd roundrect (at 3 -3) (size 1.5 1.5) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25) (chamfer_ratio 0.2) (chamfer top_left))
  (pad "6" smd circle (at 6 -3) (size 1.2 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "7" np_thru_hole circle (at -6 3) (size 1.2 1.2) (drill 1.2) (layers "*.Cu" "*.Mask"))
  (pad "8" thru_hole circle (at 6 3) (size 1.8 1.8) (drill 1) (layers "*.Cu" "*.Mask"))
  (pad "9" smd custom (at 3 3) (size 1 1) (layers "F.Cu" "F.Mask" "F.Paste") (options (clearance outline) (anchor rect)) (primitives (gr_poly (pts (xy 0 0) (xy 1 0) (xy 1 -1)) (width 0) (fill yes))))
 )
FP
run pr5-rr 'click -6 0; shot pr5-rr-a; scroll; shot pr5-rr-b' /tmp/T5.fp
run pr5-trap 'click -3 -3' /tmp/T5.fp
run pr5-chamf 'click 3 -3' /tmp/T5.fp
run pr5-circ 'click 6 -3' /tmp/T5.fp
run pr5-npth 'click -6 3' /tmp/T5.fp
run pr5-pth 'click 6 3' /tmp/T5.fp
run pr5-custom 'click 3.3 3' /tmp/T5.fp

# ── 第三輪沒成功的繪圖：圓弧（圓心→起點→終點）、文字（對話框位置）、多邊形（Enter 不會結束）──
run d-arc2 'tb "$RT_ARC"; click 0 0; click 3 0; move 0 -3; shot d-arc2-prev; click 0 -3; key Escape' /tmp/T3.fp
run d-arc3 'tb "$RT_ARC"; click 0 0; click 3 0; move -3 0; shot d-arc3-prev; click -3 0; key Escape' /tmp/T3.fp
run d-text2 'tb "$RT_TEXT"; sleep 1; move 2 2; sleep 1; shot d-text2-a; click 2 2; sleep 3; shot d-text2-b; xdotool type --delay 80 HELLO; sleep 1; shot d-text2-c; key Return; sleep 2; shot d-text2-d; key Escape' /tmp/T3.fp
run d-text-hk 'move 2 2; key ctrl+shift+t; sleep 3; shot d-text-hk-a; xdotool type --delay 80 HI; sleep 1; xdotool key Tab Tab Tab Tab; shot d-text-hk-b; xdotool key ctrl+Return; sleep 2; shot d-text-hk-c; key Escape' /tmp/T3.fp
run d-poly-enter 'tb "$RT_POLY"; click -3 -2; click 3 -2; click 0 3; key End; sleep 1; shot d-poly-end; key Escape' /tmp/T3.fp
run d-poly-45 'tb "$RT_POLY"; click -3 -2; click 3 -2; move 1 3; shot d-poly45-prev; click 1 3; click -2 1; dclick -3 -1; key Escape' /tmp/T3.fp
run d-circle-shift 'tb "$RT_CIRCLE"; click 0 0; xdotool keydown shift; move 3 1; xdotool keyup shift; shot d-circle-shift-prev; click 3 1; key Escape' /tmp/T3.fp
