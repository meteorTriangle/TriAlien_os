#!/bin/sh
# KiCad 10.0.8 封裝編輯器的 Tools › Cleanup Graphics 與 Inspect › Footprint Checker（D14-11，14-D）：
# 測試封裝放了重複的線、零長度的線、零半徑的圓、四條線圍成的矩形（方向不一）、蓋到焊盤的銅箔圖形，
# 而且屬性是 through_hole 但只有 SMD 焊盤、沒有 courtyard。
# 每個實驗只勾一個選項、按確定後存回板子，看 KiCad 實際刪了／合成了什麼。
# 執行方式同 rec-fppad.sh（腳本換成 /t/rec-fpclean.sh）。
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
C='Cleanup Graphics'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
cl() { $M open "Footprint Editor" "Tools/Cleanup Graphics..." >/dev/null 2>&1 & sleep 1.5; waitdlg "$C"; }
# 只留一個選項打勾（名稱見 cl-dlg 的控制項樹；找不到的會在 log 裡留下訊息）
only() {
  for c in "Merge lines into rectangles" "Delete redundant graphics" "Merge overlapping graphics into pads"; do
    if [ "$c" = "$1" ]; then D check "$C" "$c" on; else D check "$C" "$c" off; fi
  done
  sleep 2
}
apply() { n=$1; $M tree "$C" "/out/fpedit-$n-dlg.txt" >/dev/null 2>&1; import -window root "/out/fpedit-$n-dlg.png"; D button "$C" "Update Footprint" || D button "$C" OK; sleep 2; }

run cl-dlg 'cl; $M tree "$C" /out/fpedit-cl-dlg-tree.txt >/dev/null 2>&1; import -window root /out/fpedit-cl-dlg-1.png; D button "$C" Cancel; sleep 1'
run cl-redundant 'cl; only "Delete redundant graphics"; apply cl-redundant'
run cl-rects 'cl; only "Merge lines into rectangles"; apply cl-rects'
run cl-pads 'cl; only "Merge overlapping graphics into pads"; apply cl-pads'
# Footprint Checker：開著時讀控制項樹與截圖，關掉後存檔（標記不會存進檔案）
run ck 'K="Footprint Checker"; $M open "Footprint Editor" "Inspect/Footprint Checker" >/dev/null 2>&1 & sleep 1.5; waitdlg "$K"; sleep 2; $M tree "$K" /out/fpedit-ck-tree.txt >/dev/null 2>&1; import -window root /out/fpedit-ck-1.png; D button "$K" Close || xdotool key Escape; sleep 1'
echo finished >&2
