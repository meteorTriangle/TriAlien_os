#!/bin/sh
# KiCad 10.0.8 封裝編輯器編輯行為，第二輪（D14-3）：離格點的多選樞紐、圓弧／多邊形／文字／欄位的旋轉與翻轉、鏡射、框選方向。
# 執行方式同 rec-fp.sh，腳本換成 /t/rec-fpedit2.sh；環境變數 ONLY 限制要跑的實驗。
. /t/fpedit-lib.sh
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
# 自動縮放的倍率隨封裝而變，所以每次開啟後用 calib.py 由截圖重新校準座標換算（CALIB=1）。
CALIB=1
BOX='-10 -5.4 10 5.4'   # 不含兩個欄位
BOXALL='-10 -7 10 7'    # 含兩個欄位
# 旋轉（R）單一物件
run r2-padA 'click -6 0; key r' /tmp/T2.fp
run r2-padC 'click 6 0; key r' /tmp/T2.fp
run r2-arc 'click 3.41 -4.41; key r' /tmp/T2.fp
run r2-poly 'click -6.5 -3.5; key r' /tmp/T2.fp
run r2-text 'click 6 -4; key r' /tmp/T2.fp
run r2-ref 'click 0 -6; key r' /tmp/T2.fp
run r2-line 'click -0.5 -2.65; key r' /tmp/T2.fp
# 多選：框選 L→R 選到所有焊盤與圖形（不含兩個欄位），旋轉／翻轉／鏡射
run r2-box 'drag $BOX; key r' /tmp/T2.fp
run r2-boxall 'drag $BOXALL; key r' /tmp/T2.fp
run f2-boxall 'drag $BOXALL; key f' /tmp/T2.fp
run f2-box 'drag $BOX; key f' /tmp/T2.fp
run mv2-box 'drag $BOX; tb "$TB_MIR_V"' /tmp/T2.fp
run mh2-box 'drag $BOX; tb "$TB_MIR_H"' /tmp/T2.fp
# 單一物件的翻轉
run f2-padA 'click -6 0; key f' /tmp/T2.fp
run f2-padC 'click 6 0; key f' /tmp/T2.fp
run f2-padD 'click 0 4; key f' /tmp/T2.fp
run f2-arc 'click 3.41 -4.41; key f' /tmp/T2.fp
run f2-poly 'click -6.5 -3.5; key f' /tmp/T2.fp
run f2-text 'click 6 -4; key f' /tmp/T2.fp
run f2-ref 'click 0 -6; key f' /tmp/T2.fp
run f2-line 'click -0.5 -2.65; key f' /tmp/T2.fp
# 單一物件的鏡射
run mv2-padA 'click -6 0; tb "$TB_MIR_V"' /tmp/T2.fp
run mh2-padA 'click -6 0; tb "$TB_MIR_H"' /tmp/T2.fp
run mv2-arc 'click 3.41 -4.41; tb "$TB_MIR_V"' /tmp/T2.fp
run mh2-arc 'click 3.41 -4.41; tb "$TB_MIR_H"' /tmp/T2.fp
run mv2-poly 'click -6.5 -3.5; tb "$TB_MIR_V"' /tmp/T2.fp
run mh2-text 'click 6 -4; tb "$TB_MIR_H"' /tmp/T2.fp
run mv2-text 'click 6 -4; tb "$TB_MIR_V"' /tmp/T2.fp
run mh2-line 'click -0.5 -2.65; tb "$TB_MIR_H"' /tmp/T2.fp
# 框選方向：框 x∈[-9,3]、y∈[-5.4,1] 完整蓋住 padA、多邊形、線，只蓋到圓弧（x 2～4）的一部分。
# L→R 要整個在框內（不選圓弧），R→L 碰到就選（選圓弧）；選到的用 Delete 刪掉看剩下什麼
run box-lr 'drag -9 -5.4 3 1; key Delete' /tmp/T2.fp
run box-rl 'drag 3 1 -9 -5.4; key Delete' /tmp/T2.fp
# 選取：shift 加選、ctrl 切換
run sel-shift 'click -6 0; sclick 0 4; key Delete' /tmp/T2.fp
run sel-ctrl 'click -6 0; xdotool keydown ctrl; click 0 4; xdotool keyup ctrl; click 6 0; key Delete' /tmp/T2.fp
