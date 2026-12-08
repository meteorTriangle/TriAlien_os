#!/bin/sh
# KiCad 10.0.8 Pad Table（Edit › Pad Table...）的編輯（D14-10，14-D）：表格格子的下拉選項（Type、Shape，截圖）、
# 改尺寸與編號後按 OK 的寫回。格子位置依 rec-fpdlg.sh 的 padtable 截圖（列高約 29 px、第一列在對話框內 y≈89）。
# 執行方式同 rec-fppad.sh（腳本換成 /t/rec-fpptable.sh）。
. /t/fpedit-lib.sh
cat > /tmp/T.fp <<'FP'
 (footprint "lib:T" (layer "F.Cu") (at 100 100)
  (property "Reference" "REF**" (at 0 -6 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "T" (at 0 6 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (pad "1" smd roundrect (at -4 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "2" thru_hole oval (at 4 2) (size 2 1.4) (drill oval 1.2 0.6) (layers "*.Cu" "*.Mask"))
  (pad "" np_thru_hole circle (at 0 3) (size 1.2 1.2) (drill 1.2) (layers "*.Cu" "*.Mask"))
  (fp_line (start -5 -4) (end 5 -4) (stroke (width 0.12) (type solid)) (layer "F.SilkS"))
 )
FP
T='Pad Table'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
pt() { $M open "Footprint Editor" "Edit/Pad Table..." >/dev/null 2>&1 & sleep 1.5; waitdlg "$T"; }
ok() { D button "$T" OK; sleep 1.5; }
# 對話框內相對座標雙擊（打開格子的編輯器）後截圖
cellshot() { D at "$T" "$1" "$2"; sleep 0.4; D at "$T" "$1" "$2"; sleep 1.2; import -window root "/out/fpedit-$3.png"; xdotool key Escape; sleep 0.8; }

run pt-type 'pt; cellshot 115 118 pt-type; cellshot 245 118 pt-shape; D button "$T" Cancel'
run pt-size 'pt; D cell "$T" 505 118 2; sleep 0.5; ok'
run pt-num 'pt; D cell "$T" 30 147 7; sleep 0.5; ok'
run pt-pos 'pt; D cell "$T" 360 118 -3; sleep 0.5; ok'
echo finished >&2
