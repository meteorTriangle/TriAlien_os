#!/bin/sh
# KiCad 10.0.8 封裝編輯器第三輪（D14-3）：繪圖工具（線、矩形、圓、圓弧、多邊形、文字、焊盤）的點擊順序與預設值，
# 以及各種物件選取時的 Properties 面板（截圖，人工抄錄）。
# 執行方式同 rec-fpedit2.sh；環境變數 ONLY 限制要跑的實驗。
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

# ── Properties 面板：各種單選（T4）──
run pr-pad 'click -6 0; shot pr-pad-a; scroll; shot pr-pad-b' /tmp/T4.fp
run pr-padthru 'click 6 0; shot pr-padthru-a; scroll; shot pr-padthru-b' /tmp/T4.fp
run pr-line 'click 1.75 3.75' /tmp/T4.fp
run pr-rect 'click -4 -2' /tmp/T4.fp
run pr-rectfill 'click 2.5 -2' /tmp/T4.fp
run pr-circle 'click 4.5 2' /tmp/T4.fp
run pr-arc 'click -3.41 1.59' /tmp/T4.fp
run pr-poly 'click -1 3.25' /tmp/T4.fp
run pr-text 'click 4 4.5' /tmp/T4.fp
run pr-ref 'click 0 -6' /tmp/T4.fp
run pr-value 'click 0 6' /tmp/T4.fp
# 多選：同種（兩個焊盤）、不同種（焊盤＋線）、全選
run pr-twopads 'click -6 0; sclick 0 4' /tmp/T4.fp
run pr-padline 'click -6 0; sclick 1.75 3.75' /tmp/T4.fp
run pr-all 'key ctrl+a; sleep 1' /tmp/T4.fp
run pr-none ':' /tmp/T4.fp

# ── 繪圖工具（T3，預設作用層 F.Silkscreen）──
# 用熱鍵（Ctrl+Shift+L 等）啟動時，KiCad 會在游標目前位置立刻開始畫（第一輪實測：游標在 (4.5,7.5) 時起點就是那裡），
# 而且線段預設限制 45°／90°；所以其餘實驗改用右側工具列的按鈕啟動，第一次點擊才是起點。
run hk-line 'move 0 -2; key ctrl+shift+l; click 3 -2; key Escape; key Escape' /tmp/T3.fp
run d-line 'tb "$RT_LINE"; click -3 2; move 3 2; shot d-line-prev; click 3 2; key Escape; key Escape' /tmp/T3.fp
run d-line3 'tb "$RT_LINE"; click -3 2; click 3 2; click 3 -2; key Escape; key Escape' /tmp/T3.fp
run d-line-dbl 'tb "$RT_LINE"; click -3 2; dclick 3 2; key Escape' /tmp/T3.fp
run d-line-diag 'tb "$RT_LINE"; click -3 2; move 1 3; shot d-line-diag-prev; click 1 3; key Escape; key Escape' /tmp/T3.fp
run d-rect 'tb "$RT_RECT"; click -3 -2; move 3 2; shot d-rect-prev; click 3 2; key Escape' /tmp/T3.fp
run d-circle 'tb "$RT_CIRCLE"; click 0 0; move 2 0; shot d-circle-prev; click 2 0; key Escape' /tmp/T3.fp
run d-arc 'tb "$RT_ARC"; click 3 0; move 0 -3; shot d-arc-prev1; click 0 -3; move 2.1 -2.1; shot d-arc-prev2; click 2.1 -2.1; key Escape' /tmp/T3.fp
run d-poly 'tb "$RT_POLY"; click -3 -2; click 3 -2; move 0 3; shot d-poly-prev; click 0 3; key Return; key Escape' /tmp/T3.fp
run d-poly-dbl 'tb "$RT_POLY"; click -3 -2; click 3 -2; dclick 0 3; key Escape' /tmp/T3.fp
run d-text 'tb "$RT_TEXT"; click 2 2; sleep 3; shot d-text-dlg; xdotool type --delay 80 HELLO; sleep 1; shot d-text-typed; key Return; sleep 2; key Escape' /tmp/T3.fp
run d-pad 'tb "$RT_PAD"; move 3 2; shot d-pad-prev; click 3 2; click 4.5 2; key Escape' /tmp/T3.fp
run d-pad-click 'tb "$RT_PAD"; click 3 2; sleep 1; key Escape' /tmp/T3.fp
# 其他作用層的預設線寬與文字
run d-line-fab 'layer "$L_FAB"; tb "$RT_LINE"; click -3 2; click 3 2; key Escape; key Escape' /tmp/T3.fp
run d-line-crtyd 'layer "$L_CRTYD"; tb "$RT_LINE"; click -3 2; click 3 2; key Escape; key Escape' /tmp/T3.fp
run d-line-cu 'layer "$L_FCU"; tb "$RT_LINE"; click -3 2; click 3 2; key Escape; key Escape' /tmp/T3.fp
run d-line-edge 'layer "$L_EDGE"; tb "$RT_LINE"; click -3 2; click 3 2; key Escape; key Escape' /tmp/T3.fp
run d-rect-crtyd 'layer "$L_CRTYD"; tb "$RT_RECT"; click -3 -2; click 3 2; key Escape' /tmp/T3.fp
run d-text-fab 'layer "$L_FAB"; tb "$RT_TEXT"; click 2 2; sleep 3; xdotool type --delay 80 X; key Return; sleep 2; key Escape' /tmp/T3.fp
# 複製貼上與重複（更多案例）
run dupinc 'click -6 0; key ctrl+shift+d; move -4 2; key Return; key Escape' /tmp/T3.fp
# 拖曳（平滑移動）
run drag-pad 'drag -6 0 -3 2' /tmp/T3.fp
run drag-pad-offgrid 'drag -6 0 -2.75 2.25' /tmp/T3.fp
run drag-pad-edge 'drag -6.3 0.3 -3 2' /tmp/T3.fp
# 拖曳途中的截圖（框選的矩形外觀、移動中的物件）：drag 到一半時 shot 再放開
dragmid() { a=$(at "$1" "$2"); b=$(at "$3" "$4"); n=$5; set -- $a $b; xdotool mousemove "$1" "$2"; sleep 0.3; xdotool mousedown 1; sleep 0.3
  for i in 1 2 3 4 5 6 7 8; do xdotool mousemove $(( $1 + ($3 - $1) * i / 8 )) $(( $2 + ($4 - $2) * i / 8 )); sleep 0.1; done
  sleep 0.5; shot "$n"; xdotool mouseup 1; sleep 0.6; }
run rb-lr 'dragmid -9 -5 3 3 rb-lr-mid' /tmp/T4.fp
run rb-rl 'dragmid 3 3 -9 -5 rb-rl-mid' /tmp/T4.fp
run drag-pad-mid 'dragmid -6 0 -3 2 drag-pad-mid' /tmp/T3.fp
run hover-pad 'move -6 0; sleep 1; shot hover-pad-shot' /tmp/T3.fp
# 選取修飾鍵：Ctrl 單擊是加選／切換？Shift 單擊已選取的物件會取消嗎？Ctrl+Shift 是減選嗎？（用 Delete 看最後選到哪些）
run sel-ctrl2 'click -6 0; xdotool keydown ctrl; click 0 4; xdotool keyup ctrl; key Delete' /tmp/T3.fp
run sel-shift2 'click -6 0; sclick 0 4; sclick -6 0; key Delete' /tmp/T3.fp
run sel-ctrlshift 'click -6 0; sclick 0 4; xdotool keydown ctrl; sclick -6 0; xdotool keyup ctrl; key Delete' /tmp/T3.fp
run sel-ctrl-off 'click -6 0; sclick 0 4; xdotool keydown ctrl; click -6 0; xdotool keyup ctrl; key Delete' /tmp/T3.fp

# ── 第二輪沒成功的框選實驗（當時 drag 沒有平滑移動）：用 T2 重做 ──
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
BOX='-10 -5.4 10 5.4'   # 不含兩個欄位
BOXALL='-10 -7 10 7'    # 含兩個欄位
run b-base ':' /tmp/T2.fp
run b-rot-box 'drag $BOX; key r' /tmp/T2.fp
run b-rot-boxall 'drag $BOXALL; key r' /tmp/T2.fp
run b-flip-box 'drag $BOX; key f' /tmp/T2.fp
run b-flip-boxall 'drag $BOXALL; key f' /tmp/T2.fp
run b-mv-box 'drag $BOX; tb "$TB_MIR_V"' /tmp/T2.fp
run b-mh-box 'drag $BOX; tb "$TB_MIR_H"' /tmp/T2.fp
run b-mv-boxall 'drag $BOXALL; tb "$TB_MIR_V"' /tmp/T2.fp
run b-mh-boxall 'drag $BOXALL; tb "$TB_MIR_H"' /tmp/T2.fp
# 框選方向：框 x∈[-9,3]、y∈[-5.4,1] 完整蓋住焊盤 1、多邊形、線，只蓋到圓弧（x 2～4）的一部分。
# 由左向右要整個在框內（不選圓弧），由右向左碰到就選（選圓弧）；選到的用 Delete 刪掉看剩下什麼
run b-lr 'drag -9 -5.4 3 1; key Delete' /tmp/T2.fp
run b-rl 'drag 3 1 -9 -5.4; key Delete' /tmp/T2.fp
# 單選之後再用 Ctrl+A 全選旋轉（含欄位）
run b-rot-all 'key ctrl+a; key r' /tmp/T2.fp
# 多次旋轉：角度如何正規化（文字／欄位／焊盤超過 180° 與負角度）
run rr-text 'click 6 -4; key r; key r' /tmp/T2.fp
run rrr-text 'click 6 -4; key r; key r; key r' /tmp/T2.fp
run cw-text 'click 6 -4; key shift+r' /tmp/T2.fp
run rrr-ref 'click 0 -6; key r; key r; key r' /tmp/T2.fp
run rr-padA 'click -6 0; key r; key r' /tmp/T2.fp
run cw-padA 'click -6 0; key shift+r' /tmp/T2.fp
# 翻面後再旋轉、再翻面（欄位與文字的 mirror／angle 寫法）
run fr-text 'click 6 -4; key f; key r' /tmp/T2.fp
run ff-text 'click 6 -4; key f; key f' /tmp/T2.fp
run ff-padA 'click -6 0; key f; key f' /tmp/T2.fp

# ── 翻面與鏡射：矩形、圓、貝茲、線（T4）──
run f4-rect 'click -4 -2; key f' /tmp/T4.fp
run f4-rectfill 'click 2.5 -2; key f' /tmp/T4.fp
run f4-circle 'click 4.5 2; key f' /tmp/T4.fp
run f4-curve 'click 4.5 -4.5; key f' /tmp/T4.fp
run f4-line 'click 1.75 3.75; key f' /tmp/T4.fp
run mh4-rect 'click -4 -2; tb "$TB_MIR_H"' /tmp/T4.fp
run mv4-rect 'click -4 -2; tb "$TB_MIR_V"' /tmp/T4.fp
run mh4-circle 'click 4.5 2; tb "$TB_MIR_H"' /tmp/T4.fp
run mv4-circle 'click 4.5 2; tb "$TB_MIR_V"' /tmp/T4.fp
run mh4-curve 'click 4.5 -4.5; tb "$TB_MIR_H"' /tmp/T4.fp
run mv4-curve 'click 4.5 -4.5; tb "$TB_MIR_V"' /tmp/T4.fp
run mv4-line 'click 1.75 3.75; tb "$TB_MIR_V"' /tmp/T4.fp
run mh4-poly 'click -1 3.25; tb "$TB_MIR_H"' /tmp/T4.fp
run r4-curve 'click 4.5 -4.5; key r' /tmp/T4.fp
run r4-rectfill 'click 2.5 -2; key r' /tmp/T4.fp
run r4-padthru 'click 6 0; key r' /tmp/T4.fp
run f4-padthru 'click 6 0; key f' /tmp/T4.fp
run mh4-padthru 'click 6 0; tb "$TB_MIR_H"' /tmp/T4.fp
run mv4-padthru 'click 6 0; tb "$TB_MIR_V"' /tmp/T4.fp
