#!/bin/sh
# KiCad 10.0.8 封裝編輯器的 Inspect › Footprint Checker 按下 Run Checks 的結果（14-D；rec-fpclean.sh 只錄到開啟時的空白清單）。
# ck-run 用 rec-fpclean.sh 的測試封裝（屬性 through_hole 但只有 SMD 焊盤、沒有 courtyard、重複的線、蓋到焊盤的銅箔圖形）；
# ck-ok 是 SMD 屬性、有 courtyard 的乾淨封裝。開著時讀控制項樹與截圖，關掉後存檔。
# 執行方式同 rec-fppad.sh（腳本換成 /t/rec-fpck.sh）。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (attr through_hole)
  (pad "1" smd rect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" smd roundrect (at 4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_line (start 1 1) (end 1 1) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
  (fp_circle (center 0 -2) (end 0 -2) (stroke (width 0.12) (type solid)) (fill no) (layer "F.SilkS"))
  (fp_line (start -3 2) (end 3 2) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_line (start 3 2) (end 3 5) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_line (start 3 5) (end -3 5) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_line (start -3 5) (end -3 2) (stroke (width 0.1) (type solid)) (layer "F.Fab"))
  (fp_rect (start -4.5 -1.5) (end -3.5 -0.2) (stroke (width 0) (type solid)) (fill yes) (layer "F.Cu"))
  (fp_line (start 4 0) (end 6 0) (stroke (width 0.3) (type solid)) (layer "F.Cu"))
 )
FP
cat > /tmp/T2.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -3 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 3 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (attr smd)
  (pad "1" smd rect (at -2 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (pad "2" smd rect (at 2 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))
  (fp_rect (start -3.2 -1) (end 3.2 1) (stroke (width 0.05) (type solid)) (fill no) (layer "F.CrtYd"))
 )
FP
K='Footprint Checker'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
ck() { n=$1; $M open "Footprint Editor" "Inspect/Footprint Checker" >/dev/null 2>&1 & sleep 1.5; waitdlg "$K"; D button "$K" "Run Checks"; sleep 5; $M tree "$K" "/out/fpedit-$n-tree.txt" >/dev/null 2>&1; import -window root "/out/fpedit-$n-1.png"; D check "$K" All on; sleep 2; $M tree "$K" "/out/fpedit-$n-all-tree.txt" >/dev/null 2>&1; import -window root "/out/fpedit-$n-2.png"; D button "$K" Close || xdotool key Escape; sleep 1; }
run ck-run 'ck ck-run'
run ck-ok 'ck ck-ok' /tmp/T2.fp
echo finished >&2
