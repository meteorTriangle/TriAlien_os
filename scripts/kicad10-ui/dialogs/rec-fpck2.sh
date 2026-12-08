#!/bin/sh
# KiCad 10.0.8 封裝編輯器 Inspect › Footprint Checker 的更多情況（14-D，接 rec-fpck.sh）：
#   ck-dup    重複編號與空白編號的焊盤
#   ck-short  兩個不同編號的焊盤重疊；之後點第一列 → Delete Marker → Delete All Markers（各讀一次控制項樹）
#   ck-open   courtyard 沒有封閉、一個沒有銅層的 SMD 焊盤
#   ck-smdth  屬性 SMD 但有通孔焊盤
#   ck-th     屬性 through_hole、通孔焊盤、有 courtyard（預期沒有問題）
#   ck-noattr 沒有 (attr)、SMD 焊盤、有 courtyard
# 執行方式同 rec-fppad.sh（腳本換成 /t/rec-fpck2.sh）。
. /t/fpedit-lib.sh
H='  (property "Reference" "REF**" (at 0 -4 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 4 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))'
CY='  (fp_rect (start -4 -2.5) (end 4 2.5) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))'
fp() { printf ' (footprint "lib:T" (layer "F.Cu") (at 100 100)\n%s\n%s\n )\n' "$H" "$1" > "$2"; }
fp "  (attr smd)
  (pad \"1\" smd rect (at -2 0) (size 1.6 1.2) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
  (pad \"1\" smd rect (at 2 0) (size 1.6 1.2) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
  (pad \"\" smd rect (at 0 1.5) (size 1 0.8) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
$CY" /tmp/T3.fp
fp "  (attr smd)
  (pad \"1\" smd rect (at -0.5 0) (size 1.6 1.2) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
  (pad \"2\" smd rect (at 0.5 0) (size 1.6 1.2) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
$CY" /tmp/T4.fp
fp "  (attr smd)
  (pad \"1\" smd rect (at -2 0) (size 1.6 1.2) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
  (pad \"2\" smd rect (at 2 0) (size 1.6 1.2) (layers \"F.Mask\"))
  (fp_line (start -4 -2.5) (end 4 -2.5) (stroke (width 0.05) (type solid)) (layer \"F.CrtYd\"))
  (fp_line (start 4 -2.5) (end 4 2.5) (stroke (width 0.05) (type solid)) (layer \"F.CrtYd\"))
  (fp_line (start 4 2.5) (end -4 2.5) (stroke (width 0.05) (type solid)) (layer \"F.CrtYd\"))" /tmp/T5.fp
fp "  (attr smd)
  (pad \"1\" smd rect (at -2 0) (size 1.6 1.2) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
  (pad \"2\" thru_hole circle (at 2 0) (size 1.6 1.6) (drill 0.8) (layers \"*.Cu\" \"*.Mask\"))
$CY" /tmp/T6.fp
fp "  (attr through_hole)
  (pad \"1\" thru_hole rect (at -2 0) (size 1.6 1.6) (drill 0.8) (layers \"*.Cu\" \"*.Mask\"))
  (pad \"2\" thru_hole circle (at 2 0) (size 1.6 1.6) (drill 0.8) (layers \"*.Cu\" \"*.Mask\"))
$CY" /tmp/T7.fp
fp "  (pad \"1\" smd rect (at -2 0) (size 1.6 1.2) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
  (pad \"2\" smd rect (at 2 0) (size 1.6 1.2) (layers \"F.Cu\" \"F.Mask\" \"F.Paste\"))
$CY" /tmp/T8.fp
K='Footprint Checker'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
snap() { $M tree "$K" "/out/fpedit-$1-tree.txt" >/dev/null 2>&1; import -window root "/out/fpedit-$1.png"; }
ck() { n=$1; $M open "Footprint Editor" "Inspect/Footprint Checker" >/dev/null 2>&1 & sleep 1.5; waitdlg "$K"; D button "$K" "Run Checks"; sleep 5; D check "$K" All on; sleep 2; snap "$n-all"; }
cls() { D button "$K" Close || xdotool key Escape; sleep 1; }
run ck-dup 'ck ck-dup; cls' /tmp/T3.fp
run ck-short 'ck ck-short; D at "$K" 200 47; sleep 1; snap ck-short-sel; D button "$K" "Delete Marker"; sleep 2; snap ck-short-del; D button "$K" "Delete All Markers"; sleep 2; snap ck-short-delall; cls' /tmp/T4.fp
run ck-open 'ck ck-open; cls' /tmp/T5.fp
run ck-smdth 'ck ck-smdth; cls' /tmp/T6.fp
run ck-th 'ck ck-th; cls' /tmp/T7.fp
run ck-noattr 'ck ck-noattr; cls' /tmp/T8.fp
echo finished >&2
