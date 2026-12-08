#!/bin/sh
# KiCad 10.0.8 Pad Properties 補錄（D14-10，14-D）：rec-fppad.sh 裡沒有真的改到欄位的實驗——Fabrication property
# 用 ckey 沒選到、圓孔的欄位叫 Diameter:、長圓孔的 Y 與 Offset 的 X／Pad to die 的欄位沒有標籤（在勾選框右邊）、
# Copper layers 換 B.Cu；另外錄圓形→矩形時 thermal spoke 角度的變化。執行方式同 rec-fppad.sh（腳本換成 /t/rec-fppad3.sh）。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
 )
FP
P='Pad Properties'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
pad1() { padopen -4 0 && D tab "$P" General; }
pad2() { padopen 4 2 && D tab "$P" General; }
ok() { D button "$P" OK; sleep 1.5; }
# 錯誤對話框（內容是 HTML，讀不到文字）：先截圖再關
errshot() { sleep 1.5; import -window root "/out/fpedit-$1-err.png"; xdotool key Return; sleep 1; D button "$P" Cancel; sleep 1; }

run pad-fab1b 'pad1; D combo "$P" None "BGA pad"; ok'
run pad-fab2b 'pad1; D combo "$P" None "Fiducial, local to footprint"; ok'
run pad-fab-hs 'pad1; D combo "$P" None "Heatsink pad"; ok'
run pad-cu-b2 'pad1; D combo "$P" F.Cu B.Cu; ok'
run pad-hole2 'pad2; D text "$P" "Diameter:#2" 1.0; ok'
run pad-hole-ob2 'pad2; D combo "$P" Round Oblong; sleep 1; D text "$P" "Hole size X:" 1.2; D text "$P" "Hole size X:" 0.6 2; ok'
run pad-offset2 'pad2; D check "$P" "Offset shape from hole" on; sleep 1; D text "$P" "X:" 0.2; ok'
run pad-die2 'pad1; D check "$P" "Specify pad to die length" on; sleep 1; D text "$P" "Specify pad to die length" 1.5; ok'
run pad-delay2 'pad1; D check "$P" "Specify pad to die delay" on; sleep 1; D text "$P" "Specify pad to die delay" 12; ok'
run pad-circ-rect 'pad2; D combo "$P" Circular Rectangular; ok'
# 通孔焊盤的 Copper layers 選項（與 remove_unused_layers／keep_end_layers）
run pad-th-ends 'pad2; D combo "$P" "All copper layers" "F.Cu, B.Cu and connected layers"; ok'
run pad-th-conn 'pad2; D combo "$P" "All copper layers" "Connected layers only"; ok'
run pad-th-none 'pad2; D combo "$P" "All copper layers" None; ok'
# 錯誤訊息的截圖
run pad-size-err2 'pad1; D text "$P" "Pad size X:" 0; D button "$P" OK; errshot pad-size-err2'
run pad-ty-pth-err2 'pad1; D combo "$P" SMD Through-hole; sleep 1; D button "$P" OK; errshot pad-ty-pth-err2'
# Backdrill 分頁：各種 post machining／backdrill 的寫法，以及和 Fabrication property 並存時的順序
run pad-pm-fab 'pad2; D combo "$P" None "Castellated pad (TH only)"; D tab "$P" Backdrill; D combo "$P" "Top:" Countersink; sleep 1; D text "$P" "Size:" 1.2; ok'
run pad-pm-cb 'pad2; D tab "$P" Backdrill; D combo "$P" "Top:" Counterbore; sleep 1; D text "$P" "Size:" 1.2; ok'
run pad-pm-bot 'pad2; D tab "$P" Backdrill; D combo "$P" "Bottom:" Countersink; sleep 1; D text "$P" "Size:#2" 1.1; D text "$P" "Angle:#2" 82; ok'
run pad-bd-top 'pad2; D tab "$P" Backdrill; D combo "$P" "None#3" Top; sleep 1; D text "$P" "Top backdrill size:" 1.0; ok'
run pad-bd-both 'pad2; D tab "$P" Backdrill; D combo "$P" "None#3" "Top & bottom"; sleep 1; D text "$P" "Top backdrill size:" 1.0; D text "$P" "Bottom backdrill size:" 1.1; ok'
echo finished >&2
