#!/bin/sh
# KiCad 10.0.8 Footprint Checker：courtyard 線段端點差多少還算接上（14-D，接 rec-fpck3.sh；官方庫 Keystone 1058 差
# 0.006 mm 沒有報錯）。每個封裝的 F.CrtYd 與 B.CrtYd 各是一個在左下角留了 x 方向缺口的矩形（四段線），缺口大小不同；
# 清單子列的層名分得出是哪一面報錯。執行方式同 rec-fppad.sh（腳本換成 /t/rec-fpck4.sh）。
. /t/fpedit-lib.sh
K='Footprint Checker'
D() { python3 /t/dlgdo.py "$@" >&2; }
waitdlg() { for _ in $(seq 40); do $M list 2>/dev/null | grep -q "| $1\$" && { sleep 1.5; return 0; }; sleep 0.5; done; echo "no dialog $1" >&2; return 1; }
ck() { n=$1; $M open "Footprint Editor" "Inspect/Footprint Checker" >/dev/null 2>&1 & sleep 1.5; waitdlg "$K"; D button "$K" "Run Checks"; sleep 5; D check "$K" All on; sleep 2; $M tree "$K" "/out/fpedit-$n-all-tree.txt" >/dev/null 2>&1; import -window root "/out/fpedit-$n-all.png"; D button "$K" Close || xdotool key Escape; sleep 1; }
# box <層> <缺口>：左下角 (-4, 2.5) 的那段底線從 -4+缺口 開始
box() { g=$(python3 -c "print(round(-4 + $2, 6))"); printf '  (fp_line (start %s 2.5) (end 4 2.5) (stroke (width 0.05) (type solid)) (layer "%s"))\n  (fp_line (start 4 2.5) (end 4 -2.5) (stroke (width 0.05) (type solid)) (layer "%s"))\n  (fp_line (start 4 -2.5) (end -4 -2.5) (stroke (width 0.05) (type solid)) (layer "%s"))\n  (fp_line (start -4 -2.5) (end -4 2.5) (stroke (width 0.05) (type solid)) (layer "%s"))\n' "$g" "$1" "$1" "$1" "$1"; }
mk() { { printf ' (footprint "lib:T" (layer "F.Cu") (at 100 100)\n  (property "Reference" "REF**" (at 0 -4 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))\n  (property "Value" "T" (at 0 4 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))\n  (attr smd)\n  (pad "1" smd rect (at -2 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))\n  (pad "2" smd rect (at 2 0) (size 1.6 1.2) (layers "F.Cu" "F.Mask" "F.Paste"))\n'; box F.CrtYd "$2"; box B.CrtYd "$3"; echo ' )'; } > "/tmp/$1.fp"; }
mk g1 0.008 0.0099
mk g2 0.0101 0.012
mk g3 0.015 0.02
mk g4 0.03 0.05
run ck-g1 'ck ck-g1' /tmp/g1.fp
run ck-g2 'ck ck-g2' /tmp/g2.fp
run ck-g3 'ck ck-g3' /tmp/g3.fp
run ck-g4 'ck ck-g4' /tmp/g4.fp
echo finished >&2
