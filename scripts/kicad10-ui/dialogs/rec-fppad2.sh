#!/bin/sh
# KiCad 10.0.8 Pad Properties 的補充實驗（D14-10，14-D）：rec-fppad.sh 第一次沒有錄到的情況——
# 負數座標（dlgdo 早先把 -3.5 當成 xdotool 的選項）、SMD 換成通孔／NPTH 時要先給孔徑（不然 OK 會跳出
# Pad Properties Errors）、尺寸為 0 的錯誤訊息、圓角矩形換成倒角、通孔焊盤的 Copper layers 選項。
# 執行方式同 rec-fppad.sh（腳本換成 /t/rec-fppad2.sh）。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" thru_hole circle (at 4 2) (size 1.6 1.6) (drill 0.8) (layers "*.Cu" "*.Mask"))
  (pad "3" smd roundrect (at -4 3) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
 )
FP
P='Pad Properties'
E='Pad Properties Errors'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
pad1() { dclick -4 0; waitdlg "$P" && D tab "$P" General; }
pad2() { dclick 4 2; waitdlg "$P" && D tab "$P" General; }
pad3() { dclick -4 3; waitdlg "$P" && D tab "$P" General; }
ok() { D button "$P" OK; sleep 1.5; }
# 錯誤對話框：讀出內容後按 OK 關掉，再取消 Pad Properties
errdump() { waitdlg "$E" && { $M tree "$E" "/out/fpedit-$1-errors.txt"; D button "$E" OK; sleep 1; }; D button "$P" Cancel; sleep 1; }
# 下拉選單的選項（Copper layers 讀不到時用截圖）
choices() { python3 /t/combos.py "$P" > "/out/fpedit-$1-choices.txt" 2>&1; }

run pad-pos2 'pad1; D text "$P" "Position X:" -3.5; D text "$P" "Y:" 0.25; ok'
run pad-ty-pth2 'pad1; D combo "$P" SMD Through-hole; sleep 1; choices pad-ty-pth2; D text "$P" "Diameter:" 0.8; ok'
run pad-ty-npth2 'pad1; D combo "$P" SMD "NPTH, Mechanical"; sleep 1; D text "$P" "Diameter:" 1; ok'
run pad-ty-pth-err 'pad1; D combo "$P" SMD Through-hole; sleep 1; D button "$P" OK; sleep 1.5; errdump pad-ty-pth-err'
run pad-size-err 'pad1; D text "$P" "Pad size X:" 0; D button "$P" OK; sleep 1.5; errdump pad-size-err'
run pad-rr-chr 'pad3; D combo "$P" "Rounded rectangle" "Chamfered with other corners rounded"; ok'
run pad-rr-ch 'pad3; D combo "$P" "Rounded rectangle" "Chamfered rectangle"; ok'
run pad-th-cu 'pad2; choices pad-th-cu; D button "$P" Cancel'
run pad-paste-neg 'pad1; D tab "$P" "Clearance Overrides"; D text "$P" "Solder paste clearance:" -0.03; ok'
run pad-paste-pct2 'pad1; D tab "$P" "Clearance Overrides"; D text "$P" "Solder paste clearance:" -10%; ok'
echo finished >&2
